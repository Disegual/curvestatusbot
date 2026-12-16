import { renderPostBody, renderTitle } from './render.js';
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

export function eventStateKey(eventKey: string): string {
  return `${PREFIX}:event:${eventKey}`;
}

async function loadState(
  store: KeyValueStore,
  event: CurveEvent
): Promise<IncidentState | undefined> {
  const raw = await store.get(eventStateKey(event.key));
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
      ...(parsed.postPinned ? { postPinned: true } : {}),
      ...(parsed.postDistinguished ? { postDistinguished: true } : {}),
      ...(parsed.commentsLocked ? { commentsLocked: true } : {}),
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
  await store.set(eventStateKey(event.key), JSON.stringify(state));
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
    // Flair is cosmetic here; never block post updates because it failed.
    console.error(
      `[curve-status] Could not apply resolved flair for ${event.key}`,
      error
    );
  }
}

async function ensurePostModerationState(
  event: CurveEvent,
  state: IncidentState,
  publisher: Publisher,
  store: KeyValueStore
): Promise<void> {
  if (!state.postId) return;
  let changed = false;

  if (isResolvedStatus(event.status) && state.postPinned && publisher.unpinPost) {
    try {
      await publisher.unpinPost({ postId: state.postId });
      delete state.postPinned;
      changed = true;
      console.log(
        `[curve-status] Unpinned post ${state.postId} for resolved ${event.key}`
      );
    } catch (error) {
      // Retried on the next poll because postPinned remains set.
      console.error(
        `[curve-status] Could not unpin post ${state.postId} for ${event.key}`,
        error
      );
    }
  } else if (
    !isResolvedStatus(event.status) &&
    !state.postPinned &&
    publisher.pinPost
  ) {
    try {
      await publisher.pinPost({ postId: state.postId });
      state.postPinned = true;
      changed = true;
      console.log(`[curve-status] Pinned post ${state.postId} for ${event.key}`);
    } catch (error) {
      // Retried on the next poll because postPinned remains unset.
      console.error(
        `[curve-status] Could not pin post ${state.postId} for ${event.key}`,
        error
      );
    }
  }

  if (!state.postDistinguished && publisher.distinguishPost) {
    try {
      await publisher.distinguishPost({ postId: state.postId });
      state.postDistinguished = true;
      changed = true;
      console.log(
        `[curve-status] Distinguished post ${state.postId} for ${event.key}`
      );
    } catch (error) {
      // Retried on the next poll because postDistinguished remains unset.
      console.error(
        `[curve-status] Could not distinguish post ${state.postId} for ${event.key}`,
        error
      );
    }
  }

  if (isResolvedStatus(event.status) && !state.commentsLocked && publisher.lockPost) {
    try {
      await publisher.lockPost({ postId: state.postId });
      state.commentsLocked = true;
      changed = true;
      console.log(
        `[curve-status] Locked comments on post ${state.postId} for resolved ${event.key}`
      );
    } catch (error) {
      // Retried on the next poll because commentsLocked remains unset.
      console.error(
        `[curve-status] Could not lock comments on post ${state.postId} for ${event.key}`,
        error
      );
    }
  } else if (
    isActiveStatus(event.status) &&
    state.commentsLocked &&
    publisher.unlockPost
  ) {
    try {
      await publisher.unlockPost({ postId: state.postId });
      delete state.commentsLocked;
      changed = true;
      console.log(
        `[curve-status] Unlocked comments on post ${state.postId} for reopened ${event.key}`
      );
    } catch (error) {
      console.error(
        `[curve-status] Could not unlock comments on post ${state.postId} for ${event.key}`,
        error
      );
    }
  }

  if (changed) await saveState(store, event, state);
}

async function createPostForEvent(
  event: CurveEvent,
  state: IncidentState,
  publisher: Publisher,
  settings: SyncSettings,
  store: KeyValueStore,
  result: SyncResult
): Promise<void> {
  // Include every update known at creation time in the post body. Later
  // updates edit this same post instead of creating comments.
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
  delete state.postPinned;
  delete state.postDistinguished;
  delete state.commentsLocked;
  await saveState(store, event, state);
  result.postsCreated += 1;
  console.log(`[curve-status] Created post ${post.id} for ${event.key}`);
  await ensurePostModerationState(event, state, publisher, store);
}

async function updatePostWithMissingUpdates(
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
  const statusChanged = state.lastStatus !== undefined && state.lastStatus !== event.status;
  if (missing.length === 0 && !statusChanged) return;

  try {
    await publisher.editPost({
      postId: state.postId,
      text: renderPostBody(event, event.updates),
    });
    state.publishedUpdateIds = [
      ...new Set([
        ...state.publishedUpdateIds,
        ...event.updates.map((update) => update.id),
      ]),
    ];
    await saveState(store, event, state);
    result.postsUpdated += 1;
    console.log(
      `[curve-status] Edited post ${state.postId} for ${event.key} with ${missing.length} new update(s)`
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
    delete state.postPinned;
    delete state.postDistinguished;
    delete state.commentsLocked;
    await createPostForEvent(event, state, publisher, settings, store, result);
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

  await updatePostWithMissingUpdates(event, state, publisher, settings, store, result);
  await maybeApplyResolvedFlair(event, state, publisher, settings, store);
  await ensurePostModerationState(event, state, publisher, store);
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
    postsUpdated: 0,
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
        // because state is only advanced after a successful post creation/edit.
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
