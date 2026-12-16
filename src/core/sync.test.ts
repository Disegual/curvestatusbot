import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStatuspagePayload } from './statuspage.js';
import { syncCurveEvents } from './sync.js';
import type {
  CurveEvent,
  KeyValueStore,
  Publisher,
  SyncSettings,
} from './types.js';

class MemoryStore implements KeyValueStore {
  values = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }

  async set(
    key: string,
    value: string,
    options?: { nx?: boolean; expiration?: Date }
  ): Promise<string> {
    if (options?.nx && this.values.has(key)) return '';
    this.values.set(key, value);
    return 'OK';
  }

  async del(key: string): Promise<void> {
    this.values.delete(key);
  }
}

class FakePublisher implements Publisher {
  posts: { id: string; title: string; text: string }[] = [];
  comments: { id: string; postId: string; text: string }[] = [];
  unavailable = new Set<string>();
  failComments = false;

  async createPost(input: {
    title: string;
    text: string;
  }): Promise<{ id: string }> {
    const id = `t3_post${this.posts.length + 1}`;
    this.posts.push({ id, title: input.title, text: input.text });
    return { id };
  }

  async createComment(input: {
    postId: string;
    text: string;
  }): Promise<{ id: string }> {
    if (this.failComments || this.unavailable.has(input.postId)) {
      throw new Error('comment failed');
    }
    const id = `t1_comment${this.comments.length + 1}`;
    this.comments.push({ id, postId: input.postId, text: input.text });
    return { id };
  }

  async isPostUnavailable(postId: string): Promise<boolean> {
    return this.unavailable.has(postId);
  }
}

const settings: SyncSettings = { includeScheduledMaintenances: false };

function event(overrides: Partial<CurveEvent> = {}): CurveEvent {
  return {
    key: 'incident:inc-1',
    sourceId: 'inc-1',
    kind: 'incident',
    name: 'Payments are delayed',
    status: 'investigating',
    impact: 'major',
    createdAt: '2026-12-16T10:00:00.000Z',
    shortlink: 'https://stspg.io/example',
    components: [{ name: 'Card payments', status: 'partial_outage' }],
    updates: [
      {
        id: 'upd-1',
        status: 'investigating',
        body: 'We are investigating delayed payments.',
        createdAt: '2026-12-16T10:01:00.000Z',
      },
    ],
    ...overrides,
  };
}

async function baselineDoneStore(): Promise<MemoryStore> {
  const store = new MemoryStore();
  await store.set('curveStatus:v1:baselineDone', '2026-12-16T09:00:00.000Z');
  return store;
}

test('baseline suppresses resolved history but posts an active incident once', async () => {
  const store = new MemoryStore();
  const publisher = new FakePublisher();
  const resolved = event({
    key: 'incident:old',
    sourceId: 'old',
    name: 'Old resolved issue',
    status: 'resolved',
    resolvedAt: '2026-12-04T11:37:00.000Z',
    updates: [
      {
        id: 'old-upd',
        status: 'resolved',
        body: 'Resolved.',
        createdAt: '2026-12-04T11:37:00.000Z',
      },
    ],
  });
  const active = event();

  const first = await syncCurveEvents({
    events: [resolved, active],
    store,
    publisher,
    settings,
  });
  const second = await syncCurveEvents({
    events: [resolved, active],
    store,
    publisher,
    settings,
  });

  assert.equal(first.baseline, true);
  assert.equal(first.suppressed, 1);
  assert.equal(first.postsCreated, 1);
  assert.equal(second.postsCreated, 0);
  assert.equal(publisher.posts.length, 1);
  assert.match(publisher.posts[0]?.title ?? '', /Payments are delayed/);
});

test('new incident creates one post and duplicate polls do not duplicate it', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();

  await syncCurveEvents({ events: [event()], store, publisher, settings });
  const again = await syncCurveEvents({
    events: [event()],
    store,
    publisher,
    settings,
  });

  assert.equal(publisher.posts.length, 1);
  assert.equal(publisher.comments.length, 0);
  assert.equal(again.postsCreated, 0);
  assert.match(publisher.posts[0]?.text ?? '', /Affected services/);
  assert.match(publisher.posts[0]?.text ?? '', /2026-12-16 10:00 UTC/);
  assert.match(
    publisher.posts[0]?.text ?? '',
    /Official incident page:\*\* https:\/\/status\.curve\.com\/incidents\/inc-1/
  );
  assert.doesNotMatch(publisher.posts[0]?.text ?? '', /stspg\.io/);
});

test('multiple new updates are commented once, in chronological order', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  await syncCurveEvents({ events: [event()], store, publisher, settings });

  const updated = event({
    status: 'monitoring',
    updates: [
      ...event().updates,
      {
        id: 'upd-3',
        status: 'monitoring',
        body: 'Third update.',
        createdAt: '2026-12-16T10:20:00.000Z',
      },
      {
        id: 'upd-2',
        status: 'identified',
        body: 'Second update.',
        createdAt: '2026-12-16T10:10:00.000Z',
      },
    ],
  });
  // Parser normally sorts updates; sort here to model the real input contract.
  updated.updates.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  await syncCurveEvents({ events: [updated], store, publisher, settings });
  await syncCurveEvents({ events: [updated], store, publisher, settings });

  assert.equal(publisher.comments.length, 2);
  assert.match(publisher.comments[0]?.text ?? '', /Second update/);
  assert.match(publisher.comments[1]?.text ?? '', /Third update/);
  assert.match(
    publisher.comments[0]?.text ?? '',
    /Official incident page: https:\/\/status\.curve\.com\/incidents\/inc-1/
  );
});

test('resolution update becomes a final comment', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  await syncCurveEvents({ events: [event()], store, publisher, settings });

  const resolved = event({
    status: 'resolved',
    resolvedAt: '2026-12-16T11:00:00.000Z',
    updates: [
      ...event().updates,
      {
        id: 'upd-resolved',
        status: 'resolved',
        body: 'Payments are working normally again.',
        createdAt: '2026-12-16T11:00:00.000Z',
      },
    ],
  });
  await syncCurveEvents({ events: [resolved], store, publisher, settings });

  assert.equal(publisher.comments.length, 1);
  assert.match(publisher.comments[0]?.text ?? '', /now marked as resolved/);
});

test('incident without components or shortlink still renders with direct incident link', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  const bare = event({ components: [] });
  delete bare.shortlink;
  delete bare.impact;

  await syncCurveEvents({ events: [bare], store, publisher, settings });

  assert.equal(publisher.posts.length, 1);
  assert.match(
    publisher.posts[0]?.text ?? '',
    /https:\/\/status\.curve\.com\/incidents\/inc-1/
  );
  assert.doesNotMatch(publisher.posts[0]?.text ?? '', /Affected services/);
});

test('comment failure leaves update unpublished for the next poll', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  await syncCurveEvents({ events: [event()], store, publisher, settings });

  const updated = event({
    updates: [
      ...event().updates,
      {
        id: 'upd-2',
        status: 'identified',
        body: 'Retry me.',
        createdAt: '2026-12-16T10:10:00.000Z',
      },
    ],
  });
  publisher.failComments = true;
  const failed = await syncCurveEvents({
    events: [updated],
    store,
    publisher,
    settings,
  });
  publisher.failComments = false;
  const retried = await syncCurveEvents({
    events: [updated],
    store,
    publisher,
    settings,
  });

  assert.equal(failed.errors.length, 1);
  assert.equal(retried.commentsCreated, 1);
  assert.equal(publisher.comments.length, 1);
});

test('deleted stored post is replaced once with the full update history', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  await syncCurveEvents({ events: [event()], store, publisher, settings });
  publisher.unavailable.add('t3_post1');

  const updated = event({
    updates: [
      ...event().updates,
      {
        id: 'upd-2',
        status: 'identified',
        body: 'Replacement should include this.',
        createdAt: '2026-12-16T10:10:00.000Z',
      },
    ],
  });
  const result = await syncCurveEvents({
    events: [updated],
    store,
    publisher,
    settings,
  });

  assert.equal(result.postsCreated, 1);
  assert.equal(publisher.posts.length, 2);
  assert.match(publisher.posts[1]?.text ?? '', /Replacement should include this/);
  assert.equal(publisher.comments.length, 0);
});

test('parser accepts Statuspage shape and sorts updates chronologically', () => {
  const parsed = parseStatuspagePayload(
    {
      incidents: [
        {
          id: 'abc',
          name: 'Example',
          status: 'identified',
          impact: 'minor',
          created_at: '2026-12-16T10:00:00.000Z',
          shortlink: 'https://stspg.io/abc',
          components: [{ name: 'App', status: 'degraded_performance' }],
          incident_updates: [
            {
              id: 'u2',
              status: 'identified',
              body: 'Second',
              created_at: '2026-12-16T10:05:00.000Z',
            },
            {
              id: 'u1',
              status: 'investigating',
              body: 'First',
              created_at: '2026-12-16T10:01:00.000Z',
            },
          ],
        },
      ],
    },
    'incident'
  );

  assert.equal(parsed.length, 1);
  assert.deepEqual(
    parsed[0]?.updates.map((update) => update.id),
    ['u1', 'u2']
  );
});

test('parser rejects an API payload without incidents array', () => {
  assert.throws(
    () => parseStatuspagePayload({ status: { indicator: 'none' } }, 'incident'),
    /did not contain incidents/
  );
});
