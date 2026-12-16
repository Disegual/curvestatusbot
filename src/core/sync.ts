import { renderPostBody, renderTitle, renderUpdateComment } from './render.js';
import { isActiveStatus, isResolvedStatus } from './statuspage.js';
import type {
  CurveEvent,
  IncidentState,
  KeyValueStore,
  Publisher,
  SyncResult,
  SyncSettings,
} from './types.js';

const PREFIX = 'curveStatus:v1';
const BASELINE_KEY = `${PREFIX}:baselineDone`;
const LOCK_KEY = `${PREFIX}:lock`;

function stateKey(eventKey: string): string {
  return `${PREFIX}:event:${eventKey}`;
}

async function loadState(
  store: KeyValueStore,
  event: CurveEvent
): Promise<IncidentState | undefined> {
  const raw = await store.get(stateKey(event.key));
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<IncidentState>;
    return {
      publishedUpdateIds: Array.isArray(parsed.publishedUpdateIds)
        ? parsed.publishedUpdateIds.filter(
            (id): id is string => typeof id === 'string'
          )
        : [],
      baseline: Boolean(parsed.baseline),
      suppressed: Boolean(parsed.suppressed),
      updatedAt:
        typeof parsed.updatedAt === 'string'
          ? parsed.updatedAt
          : new Date().toISOString(),
      ...(typeof parsed.postId === 'string' ? { postId: parsed.postId } : {}),
      ...(parsed.resolvedFlairApplied
        ? { resolvedFlairApplied: true }
        : {}),
      ...(typeof parsed.replacementCount === 'number'
        ? { replacementCount: parsed.replacementCount }
        : {}),
      ...(typeof parsed.lastStatus === 'string'
        ? { lastStatus: parsed.lastStatus }
        : {}),
    };
  } catch {
    console.error(`[curve-status] Corrupt Redis state for ${event.key}; ignoring it`);
    return undefined;
  }
}

async function saveState(
  store: KeyValueStore,
  event: CurveEvent,
  state: IncidentState
): Promise<void> {
  state.updatedAt = new Date().toISOString();
  state.lastStatus = event.status;
  await store.set(stateKey(event.key), JSON.stringify(state));
}

function flairForNewPost(
  event: CurveEvent,
  settings: SyncSettings
): { flairId?: string; flairText?: string } {
  if (isResolvedStatus(event.status) && settings.resolvedFlairId) {
    return {
      flairId: settings.resolvedFlairId,
      ...(settings.resolvedFlairText
        ? { flairText: settings.resolvedFlairText }
        : {}),
    };
  }
  return {
    ...(settings.postFlairId ? { flairId: settings.postFlairId } : {}),
    ...(settings.postFlairText ? { flairText: settings.postFlairText } : {}),
  };
}

async function maybeApplyResolvedFlair(
  event: CurveEvent,
  state: IncidentState,
  publisher: Publisher,
  settings: SyncSettings,
  store: KeyValueStore
): Promise<void> {
  if (
    !state.postId ||
    state.resolvedFlairApplied ||
    !isResolvedStatus(event.status) ||
    !settings.resolvedFlairId ||
    !publisher.setPostFlair
  ) {
    return;
  }
  try {
    await publisher.setPostFlair({
      postId: state.postId,
      flairId: settings.resolvedFlairId,
      ...(settings.resolvedFlairText
        ? { flairText: settings.resolvedFlairText }
        : {}),
    });
    state.resolvedFlairApplied = true;
    await saveState(store, event, state);
  } catch (error) {
    // Flair is cosmetic here; never block update comments because it failed.
    console.error(
      `[curve-status] Could not apply resolved flair for ${event.key}`,
      error
    );
  }
}

async function createPostForEvent(
  event: CurveEvent,
  state: IncidentState,
  publisher: Publisher,
  settings: SyncSettings,
  store: KeyValueStore,
  result: SyncResult
): Promise<void> {
  // Include every update known at creation time in the post body. This avoids
  // comment spam when an incident is first seen with several updates, while
  // later updates still get their own comments.
  const post = await publisher.createPost({
    title: renderTitle(event),
    text: renderPostBody(event, event.updates),
    ...flairForNewPost(event, settings),
  });
  state.postId = post.id;
  state.suppressed = false;
  state.publishedUpdateIds = [
    ...new Set([
      ...state.publishedUpdateIds,
      ...event.updates.map((update) => update.id),
    ]),
  ];
  if (isResolvedStatus(event.status) && settings.resolvedFlairId) {
    state.resolvedFlairApplied = true;
  }
  await saveState(store, event, state);
  result.postsCreated += 1;
  console.log(`[curve-status] Created post ${post.id} for ${event.key}`);
}

async function publishMissingUpdates(
  event: CurveEvent,
  state: IncidentState,
  publisher: Publisher,
  settings: SyncSettings,
  store: KeyValueStore,
  result: SyncResult
): Promise<void> {
  if (!state.postId) return;
  const published = new Set(state.publishedUpdateIds);
  const missing = event.updates.filter((update) => !published.has(update.id));

  for (const update of missing) {
    try {
      const comment = await publisher.createComment({
        postId: state.postId,
        text: renderUpdateComment(event, update),
      });
      state.publishedUpdateIds.push(update.id);
      // Save after every comment: a crash later in the loop must not cause
      // this update to be commented again on the next poll.
      await saveState(store, event, state);
      result.commentsCreated += 1;
      console.log(
        `[curve-status] Commented update ${update.id} on ${state.postId} as ${comment.id}`
      );
    } catch (error) {
      const unavailable = publisher.isPostUnavailable
        ? await publisher.isPostUnavailable(state.postId).catch(() => false)
        : false;
      if (!unavailable) throw error;

      console.error(
        `[curve-status] Stored post ${state.postId} for ${event.key} is unavailable; creating one replacement post`
      );
      state.replacementCount = (state.replacementCount ?? 0) + 1;
      delete state.postId;
      delete state.resolvedFlairApplied;
      await createPostForEvent(event, state, publisher, settings, store, result);
      return;
    }
  }
}

async function processEvent(
  event: CurveEvent,
  baselinePoll: boolean,
  store: KeyValueStore,
  publisher: Publisher,
  settings: SyncSettings,
  result: SyncResult
): Promise<void> {
  let state = await loadState(store, event);

  if (!state) {
    const suppressBaselineHistory =
      baselinePoll && !isActiveStatus(event.status);
    state = {
      publishedUpdateIds: suppressBaselineHistory
        ? event.updates.map((update) => update.id)
        : [],
      baseline: baselinePoll,
      suppressed: suppressBaselineHistory,
      updatedAt: new Date().toISOString(),
    };
    await saveState(store, event, state);
    if (suppressBaselineHistory) {
      result.suppressed += 1;
      console.log(
        `[curve-status] Baseline: suppressed historical ${event.key} (${event.status})`
      );
      return;
    }
    // Baseline active incidents and every genuinely new incident get a post.
    await createPostForEvent(event, state, publisher, settings, store, result);
    return;
  }

  if (state.suppressed) {
    // A resolved historical event stays silent, including a later postmortem.
    // If Curve ever reopens it as active, treat that as newsworthy again.
    if (!isActiveStatus(event.status)) {
      state.publishedUpdateIds = [
        ...new Set([
          ...state.publishedUpdateIds,
          ...event.updates.map((update) => update.id),
        ]),
      ];
      await saveState(store, event, state);
      return;
    }
    state.suppressed = false;
    await createPostForEvent(event, state, publisher, settings, store, result);
    return;
  }

  if (!state.postId) {
    // Previous post creation failed after state was saved; retry next poll.
    await createPostForEvent(event, state, publisher, settings, store, result);
    return;
  }

  await publishMissingUpdates(event, state, publisher, settings, store, result);
  await maybeApplyResolvedFlair(event, state, publisher, settings, store);
}

/**
 * Synchronize already-fetched events. Fetching is kept outside this function
 * so an API/network failure cannot create posts or mark a baseline.
 */
export async function syncCurveEvents(input: {
  events: CurveEvent[];
  store: KeyValueStore;
  publisher: Publisher;
  settings: SyncSettings;
}): Promise<SyncResult> {
  const result: SyncResult = {
    baseline: false,
    fetched: input.events.length,
    postsCreated: 0,
    commentsCreated: 0,
    suppressed: 0,
    skippedLocked: false,
    errors: [],
  };

  const lockToken = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const lockResult = await input.store.set(LOCK_KEY, lockToken, {
    nx: true,
    expiration: new Date(Date.now() + 4 * 60 * 1000),
  });
  if (lockResult !== 'OK') {
    result.skippedLocked = true;
    console.log('[curve-status] Another sync is already running; skipping');
    return result;
  }

  try {
    const baselinePoll = !(await input.store.get(BASELINE_KEY));
    result.baseline = baselinePoll;

    for (const event of input.events) {
      try {
        await processEvent(
          event,
          baselinePoll,
          input.store,
          input.publisher,
          input.settings,
          result
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result.errors.push(`${event.key}: ${message}`);
        console.error(`[curve-status] Failed processing ${event.key}`, error);
        // Continue with other incidents; unpublished work is retried next poll
        // because state is only advanced after a successful post/comment.
      }
    }

    if (baselinePoll && result.errors.length === 0) {
      await input.store.set(BASELINE_KEY, new Date().toISOString());
    }
    return result;
  } finally {
    const currentLock = await input.store.get(LOCK_KEY).catch(() => undefined);
    if (currentLock === lockToken) {
      await input.store.del(LOCK_KEY).catch(() => undefined);
    }
  }
}
