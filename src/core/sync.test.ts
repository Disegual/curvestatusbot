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
  edits: { postId: string; text: string }[] = [];
  unavailable = new Set<string>();
  pinned: string[] = [];
  unpinned: string[] = [];
  distinguished: string[] = [];
  undistinguished: string[] = [];
  locked: string[] = [];
  unlocked: string[] = [];
  failEdits = false;

  async createPost(input: {
    title: string;
    text: string;
  }): Promise<{ id: string }> {
    const id = `t3_post${this.posts.length + 1}`;
    this.posts.push({ id, title: input.title, text: input.text });
    return { id };
  }

  async editPost(input: { postId: string; text: string }): Promise<void> {
    if (this.failEdits || this.unavailable.has(input.postId)) {
      throw new Error('edit failed');
    }
    this.edits.push({ postId: input.postId, text: input.text });
    const post = this.posts.find((candidate) => candidate.id === input.postId);
    if (post) post.text = input.text;
  }

  async pinPost(input: { postId: string }): Promise<void> {
    this.pinned.push(input.postId);
  }

  async unpinPost(input: { postId: string }): Promise<void> {
    this.unpinned.push(input.postId);
  }

  async distinguishPost(input: { postId: string }): Promise<void> {
    this.distinguished.push(input.postId);
  }

  async undistinguishPost(input: { postId: string }): Promise<void> {
    this.undistinguished.push(input.postId);
  }

  async lockPost(input: { postId: string }): Promise<void> {
    this.locked.push(input.postId);
  }

  async unlockPost(input: { postId: string }): Promise<void> {
    this.unlocked.push(input.postId);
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
    components: [
      { name: 'Transactions processing', status: 'partial_outage' },
      { name: 'In-app Curve functionality', status: 'degraded_performance' },
      {
        name: 'Mobile wallet and wearables (Apple Pay, Google Pay, Samsung Pay, etc)',
        status: 'partial_outage',
      },
    ],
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
  assert.equal(publisher.posts[0]?.title, 'Curve Status Update: Payments are delayed');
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
  assert.equal(publisher.edits.length, 0);
  assert.equal(again.postsCreated, 0);
  assert.deepEqual(publisher.pinned, ['t3_post1']);
  assert.deepEqual(publisher.distinguished, ['t3_post1']);
  assert.deepEqual(publisher.locked, []);
  assert.match(
    publisher.posts[0]?.text ?? '',
    /This incident affected: Transactions processing, In-app Curve functionality, and Mobile wallet and wearables \(Apple Pay, Google Pay, Samsung Pay, etc\)\./
  );
  assert.match(publisher.posts[0]?.text ?? '', /^Dec 16 , 10:01 UTC\n\nInvestigating - We are investigating delayed payments\./);
  assert.match(
    publisher.posts[0]?.text ?? '',
    /via Curve Status - Incident History\nhttps:\/\/status\.curve\.com\/incidents\/inc-1$/
  );
  assert.doesNotMatch(publisher.posts[0]?.text ?? '', /stspg\.io/);
});

test('multiple new updates edit the post once, separated by ***', async () => {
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

  assert.equal(publisher.edits.length, 1);
  assert.match(publisher.posts[0]?.text ?? '', /Second update/);
  assert.match(publisher.posts[0]?.text ?? '', /Third update/);
  assert.match(
    publisher.posts[0]?.text ?? '',
    /Second update\.[\s\S]*\n\n\*\*\*\n\nDec 16 , 10:20 UTC\n\nMonitoring - Third update\./
  );
  assert.match(
    publisher.posts[0]?.text ?? '',
    /via Curve Status - Incident History\nhttps:\/\/status\.curve\.com\/incidents\/inc-1$/
  );
  assert.doesNotMatch(publisher.posts[0]?.text ?? '', /added as comments/);
});

test('resolution update edits the post', async () => {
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

  assert.equal(publisher.edits.length, 1);
  assert.deepEqual(publisher.pinned, ['t3_post1']);
  assert.deepEqual(publisher.unpinned, ['t3_post1']);
  assert.deepEqual(publisher.locked, ['t3_post1']);
  assert.match(publisher.posts[0]?.text ?? '', /Dec 16 , 11:00 UTC\n\nResolved - Payments are working normally again\./);
  assert.match(publisher.posts[0]?.text ?? '', /Payments are working normally again/);

  const reopened = event({
    status: 'investigating',
    updates: [
      ...resolved.updates,
      {
        id: 'upd-reopened',
        status: 'investigating',
        body: 'The issue has returned.',
        createdAt: '2026-12-16T11:10:00.000Z',
      },
    ],
  });
  await syncCurveEvents({ events: [reopened], store, publisher, settings });
  assert.deepEqual(publisher.unlocked, ['t3_post1']);
  assert.deepEqual(publisher.pinned, ['t3_post1', 't3_post1']);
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
  assert.doesNotMatch(publisher.posts[0]?.text ?? '', /This incident affected:/);
});

test('edit failure leaves update unpublished for the next poll', async () => {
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
  publisher.failEdits = true;
  const failed = await syncCurveEvents({
    events: [updated],
    store,
    publisher,
    settings,
  });
  publisher.failEdits = false;
  const retried = await syncCurveEvents({
    events: [updated],
    store,
    publisher,
    settings,
  });

  assert.equal(failed.errors.length, 1);
  assert.equal(retried.postsUpdated, 1);
  assert.equal(publisher.edits.length, 1);
  assert.match(publisher.posts[0]?.text ?? '', /Retry me/);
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
  assert.equal(publisher.edits.length, 0);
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

test('silent Curve changes edit the existing post', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  await syncCurveEvents({ events: [event()], store, publisher, settings });
  const changed = event({
    components: [{ name: 'Curve Pay', status: 'partial_outage' }],
    updates: [
      {
        id: 'upd-1',
        status: 'investigating',
        body: 'We are investigating delayed payments and card declines.',
        createdAt: '2026-12-16T10:01:00.000Z',
      },
    ],
  });
  await syncCurveEvents({ events: [changed], store, publisher, settings });
  assert.equal(publisher.edits.length, 1);
  assert.match(publisher.posts[0]?.text ?? '', /card declines/);
  assert.match(publisher.posts[0]?.text ?? '', /This incident affected: Curve Pay/);
});

test('scheduled maintenance is announced 24 hours before it starts', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  const maintenance = event({
    key: 'maintenance:maint-1',
    sourceId: 'maint-1',
    kind: 'maintenance',
    name: 'Planned maintenance',
    status: 'scheduled',
    scheduledFor: '2026-12-20T10:00:00.000Z',
    scheduledUntil: '2026-12-20T11:00:00.000Z',
    updates: [],
  });
  const maintenanceSettings: SyncSettings = {
    includeScheduledMaintenances: true,
  };
  await syncCurveEvents({
    events: [maintenance],
    store,
    publisher,
    settings: maintenanceSettings,
    now: new Date('2026-12-16T10:00:00.000Z'),
  });
  assert.equal(publisher.posts.length, 0);
  await syncCurveEvents({
    events: [maintenance],
    store,
    publisher,
    settings: maintenanceSettings,
    now: new Date('2026-12-19T10:00:00.000Z'),
  });
  assert.equal(publisher.posts.length, 1);
  assert.deepEqual(publisher.pinned, ['t3_post1']);
});

test('pin distinguish and lock settings control moderation state', async () => {
  const store = await baselineDoneStore();
  const publisher = new FakePublisher();
  const off: SyncSettings = {
    includeScheduledMaintenances: false,
    pinPosts: false,
    distinguishPosts: false,
    lockResolvedPosts: false,
  };
  await syncCurveEvents({ events: [event()], store, publisher, settings: off });
  const resolved = event({
    status: 'resolved',
    updates: [
      ...event().updates,
      {
        id: 'upd-resolved',
        status: 'resolved',
        body: 'Fixed.',
        createdAt: '2026-12-16T11:00:00.000Z',
      },
    ],
  });
  await syncCurveEvents({ events: [resolved], store, publisher, settings: off });
  assert.deepEqual(publisher.pinned, []);
  assert.deepEqual(publisher.distinguished, []);
  assert.deepEqual(publisher.locked, []);

  const store2 = await baselineDoneStore();
  const publisher2 = new FakePublisher();
  await syncCurveEvents({ events: [event()], store: store2, publisher: publisher2, settings });
  await syncCurveEvents({ events: [event()], store: store2, publisher: publisher2, settings: off });
  assert.deepEqual(publisher2.unpinned, ['t3_post1']);
  assert.deepEqual(publisher2.undistinguished, ['t3_post1']);
});

test('repair force recreates suppressed or unavailable latest posts', async () => {
  const store = new MemoryStore();
  const publisher = new FakePublisher();
  const resolved = event({
    status: 'resolved',
    updates: [
      ...event().updates,
      {
        id: 'upd-resolved',
        status: 'resolved',
        body: 'Fixed.',
        createdAt: '2026-12-16T11:00:00.000Z',
      },
    ],
  });
  await syncCurveEvents({ events: [resolved], store, publisher, settings });
  assert.equal(publisher.posts.length, 0);
  await syncCurveEvents({
    events: [resolved],
    store,
    publisher,
    settings,
    forceEventKey: resolved.key,
  });
  assert.equal(publisher.posts.length, 1);
  publisher.unavailable.add('t3_post1');
  await syncCurveEvents({
    events: [resolved],
    store,
    publisher,
    settings,
    forceEventKey: resolved.key,
  });
  assert.equal(publisher.posts.length, 2);
});
