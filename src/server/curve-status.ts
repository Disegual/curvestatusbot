import { context, reddit, redis, settings } from '@devvit/web/server';
import type { T3 } from '@devvit/web/shared';
import { formatBotHealth, type BotHealthState } from '../core/health.js';
import {
  selectLatestEvent,
  selectScheduledMaintenance,
} from '../core/latest.js';
import { eventUrl, statusLabel } from '../core/render.js';
import { parseStatuspagePayload } from '../core/statuspage.js';
import { eventStateKey, syncCurveEvents } from '../core/sync.js';
import type {
  CurveEvent,
  Publisher,
  SyncResult,
  SyncSettings,
} from '../core/types.js';

const INCIDENTS_URL = 'https://status.curve.com/api/v2/incidents.json';
const MAINTENANCES_URL =
  'https://status.curve.com/api/v2/scheduled-maintenances.json';
const HEALTH_KEY = 'curveStatus:v1:health';

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: {
      accept: 'application/json',
      'user-agent': 'curvestatusbot Devvit app for r/CurveCard',
    },
  });
  if (!response.ok) {
    throw new Error(`Curve Status fetch failed: HTTP ${response.status} ${url}`);
  }
  return response.json() as Promise<unknown>;
}

async function loadHealthState(): Promise<BotHealthState> {
  try {
    const raw = await redis.get(HEALTH_KEY);
    return raw ? (JSON.parse(raw) as BotHealthState) : {};
  } catch (error) {
    console.error('[curve-status] Could not load bot health state', error);
    return {};
  }
}

async function recordHealthState(
  patch: Partial<BotHealthState>
): Promise<BotHealthState> {
  const next = { ...(await loadHealthState()), ...patch };
  try {
    await redis.set(HEALTH_KEY, JSON.stringify(next));
  } catch (error) {
    console.error('[curve-status] Could not save bot health state', error);
  }
  return next;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function storedPostUrl(event: CurveEvent): Promise<string | undefined> {
  try {
    const rawState = await redis.get(eventStateKey(event.key));
    const state = rawState
      ? (JSON.parse(rawState) as { postId?: unknown })
      : undefined;
    if (typeof state?.postId !== 'string' || !state.postId) return undefined;
    const post = await reddit.getPostById(state.postId as T3);
    if (post.removed || post.removedByCategory === 'deleted') return undefined;
    return post.permalink.startsWith('https://')
      ? post.permalink
      : `https://www.reddit.com${post.permalink}`;
  } catch (error) {
    console.error(
      `[curve-status] Could not look up Reddit post for ${event.key}`,
      error
    );
    return undefined;
  }
}

async function getSyncSettings(
  subredditName: string
): Promise<
  SyncSettings & { enabled: boolean }
> {
  const [
    enabled,
    includeScheduledMaintenances,
    pinPosts,
    distinguishPosts,
    lockResolvedPosts,
  ] = await Promise.all([
    settings.get<boolean>('enabled'),
    settings.get<boolean>('includeScheduledMaintenances'),
    settings.get<boolean>('pinPosts'),
    settings.get<boolean>('distinguishPosts'),
    settings.get<boolean>('lockResolvedPosts'),
  ]);

  let postFlairId: string | undefined;
  try {
    const templates = await reddit.getPostFlairTemplates(subredditName);
    const normalize = (value: string) =>
      value.replace(/\s+/g, '').toLocaleLowerCase();
    postFlairId = templates.find(
      (template) => normalize(template.text) === normalize('⚡Service Update')
    )?.id;
  } catch (error) {
    console.error(
      `[curve-status] Could not look up the Service Update flair in r/${subredditName}`,
      error
    );
  }
  return {
    enabled: enabled ?? true,
    includeScheduledMaintenances: includeScheduledMaintenances ?? false,
    pinPosts: pinPosts ?? true,
    distinguishPosts: distinguishPosts ?? true,
    lockResolvedPosts: lockResolvedPosts ?? true,
    ...(postFlairId ? { postFlairId } : {}),
  };
}

function createPublisher(subredditName: string): Publisher {
  return {
    async createPost(input) {
      const post = await reddit.submitPost({
        subredditName,
        title: input.title,
        text: input.text,
        runAs: 'APP',
        sendreplies: false,
        ...(input.flairId ? { flairId: input.flairId } : {}),
      });
      return { id: post.id };
    },
    async editPost(input) {
      const post = await reddit.getPostById(input.postId as T3);
      await post.edit({ text: input.text });
    },
    async isPostUnavailable(postId) {
      try {
        const post = await reddit.getPostById(postId as T3);
        return post.removed || post.removedByCategory === 'deleted';
      } catch (error) {
        console.error(
          `[curve-status] Could not verify stored post ${postId}`,
          error
        );
        return false;
      }
    },
    async pinPost(input) {
      const post = await reddit.getPostById(input.postId as T3);
      await post.sticky();
    },
    async unpinPost(input) {
      const post = await reddit.getPostById(input.postId as T3);
      await post.unsticky();
    },
    async distinguishPost(input) {
      const post = await reddit.getPostById(input.postId as T3);
      await post.distinguish();
    },
    async undistinguishPost(input) {
      const post = await reddit.getPostById(input.postId as T3);
      await post.undistinguish();
    },
    async lockPost(input) {
      const post = await reddit.getPostById(input.postId as T3);
      await post.lock();
    },
    async unlockPost(input) {
      const post = await reddit.getPostById(input.postId as T3);
      await post.unlock();
    },
  };
}

export async function runCurveStatusSync(
  source: 'install' | 'upgrade' | 'scheduler' | 'menu',
  options: { forceEventKey?: string; incidentsOnly?: boolean } = {}
): Promise<SyncResult & { enabled: boolean }> {
  const subredditName =
    context.subredditName ?? (await reddit.getCurrentSubreddit()).name;
  const syncSettings = await getSyncSettings(subredditName);
  if (!syncSettings.enabled && !options.forceEventKey) {
    console.log(`[curve-status] Sync from ${source} skipped: disabled`);
    return {
      enabled: false,
      baseline: false,
      fetched: 0,
      postsCreated: 0,
      postsUpdated: 0,
      suppressed: 0,
      skippedLocked: false,
      errors: [],
    };
  }

  await recordHealthState({ lastAttemptAt: new Date().toISOString() });
  try {
    // Fetch first, mutate Reddit/Redis second. A network or API-shape failure
    // therefore creates nothing and is simply retried on the next cron tick.
    const incidentsPayload = await fetchJson(INCIDENTS_URL);
    const events: CurveEvent[] = parseStatuspagePayload(
      incidentsPayload,
      'incident'
    );

    if (syncSettings.includeScheduledMaintenances && !options.incidentsOnly) {
      const maintenancesPayload = await fetchJson(MAINTENANCES_URL);
      events.push(
        ...parseStatuspagePayload(maintenancesPayload, 'maintenance')
      );
      events.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }

    const syncEvents = options.forceEventKey
      ? events.filter((event) => event.key === options.forceEventKey)
      : events;
    const result = await syncCurveEvents({
      events: syncEvents,
      store: redis,
      publisher: createPublisher(subredditName),
      settings: syncSettings,
      ...(options.forceEventKey
        ? { forceEventKey: options.forceEventKey }
        : {}),
    });
    const latest = selectLatestEvent(
      events.filter((event) => event.kind === 'incident')
    );
    const lastPostUrl = latest ? await storedPostUrl(latest) : undefined;
    await recordHealthState({
      lastSuccessAt: new Date().toISOString(),
      ...(latest
        ? {
            lastIncidentName: latest.name,
            lastIncidentStatus: statusLabel(latest.status),
          }
        : {}),
      ...(lastPostUrl ? { lastPostUrl } : {}),
    });
    console.log(
      `[curve-status] Sync from ${source} for r/${subredditName}:`,
      result
    );
    return { enabled: true, ...result };
  } catch (error) {
    await recordHealthState({
      lastErrorAt: new Date().toISOString(),
      lastError: errorMessage(error),
    });
    throw error;
  }
}


export type LatestCurveStatus = {
  text: string;
  url: string;
  appearance: 'neutral' | 'success';
};

/** Fetch Curve Status now and summarise the current/latest incident for a menu toast. */
export async function getLatestCurveStatus(): Promise<LatestCurveStatus> {
  const payload = await fetchJson(INCIDENTS_URL);
  const events = parseStatuspagePayload(payload, 'incident');
  const latest = selectLatestEvent(events);
  if (!latest) {
    return {
      text: 'Curve Status: no incidents reported.',
      url: 'https://status.curve.com',
      appearance: 'success',
    };
  }
  const name = latest.name.replace(/\s+/g, ' ').trim();
  const shortName = name.length > 110 ? `${name.slice(0, 107).trimEnd()}...` : name;
  return {
    text: `Latest Curve Status: ${statusLabel(latest.status)} — ${shortName}`,
    url: eventUrl(latest),
    appearance: latest.status === 'resolved' ? 'success' : 'neutral',
  };
}

/**
 * Fetch scheduled maintenances now for the moderator shortcut. This works
 * even when maintenance posting is disabled; if a Reddit post already exists
 * for the selected maintenance, open that post, otherwise open Curve's page.
 */
export async function getScheduledMaintenance(): Promise<LatestCurveStatus> {
  const payload = await fetchJson(MAINTENANCES_URL);
  const events = parseStatuspagePayload(payload, 'maintenance');
  const maintenance = selectScheduledMaintenance(events);
  if (!maintenance) {
    return {
      text: 'Curve Status: no scheduled maintenances reported.',
      url: 'https://status.curve.com',
      appearance: 'success',
    };
  }

  const url = (await storedPostUrl(maintenance)) ?? eventUrl(maintenance);

  const name = maintenance.name.replace(/\s+/g, ' ').trim();
  const shortName = name.length > 100 ? `${name.slice(0, 97).trimEnd()}...` : name;
  return {
    text: `Scheduled maintenance: ${statusLabel(maintenance.status)} — ${shortName}`,
    url,
    appearance:
      maintenance.status.toLowerCase() === 'completed'
        ? 'success'
        : 'neutral',
  };
}

/** Moderator health check: live fetch plus last recorded sync state. */
export async function getBotHealth(): Promise<LatestCurveStatus> {
  const enabled = (await settings.get<boolean>('enabled')) ?? true;
  await recordHealthState({ lastAttemptAt: new Date().toISOString() });
  try {
    const payload = await fetchJson(INCIDENTS_URL);
    const events = parseStatuspagePayload(payload, 'incident');
    const latest = selectLatestEvent(events);
    const lastPostUrl = latest ? await storedPostUrl(latest) : undefined;
    const state = await recordHealthState({
      lastSuccessAt: new Date().toISOString(),
      ...(latest
        ? {
            lastIncidentName: latest.name,
            lastIncidentStatus: statusLabel(latest.status),
          }
        : {}),
      ...(lastPostUrl ? { lastPostUrl } : {}),
    });
    return {
      text: formatBotHealth({ enabled, fetchOk: true, state }),
      url: lastPostUrl ?? (latest ? eventUrl(latest) : 'https://status.curve.com'),
      appearance: 'success',
    };
  } catch (error) {
    const state = await recordHealthState({
      lastErrorAt: new Date().toISOString(),
      lastError: errorMessage(error),
    });
    return {
      text: formatBotHealth({ enabled, fetchOk: false, state }),
      url: state.lastPostUrl ?? 'https://status.curve.com',
      appearance: 'neutral',
    };
  }
}

/** Moderator repair: refresh or recreate the latest incident post. */
export async function repairLatestPost(): Promise<LatestCurveStatus> {
  const payload = await fetchJson(INCIDENTS_URL);
  const events = parseStatuspagePayload(payload, 'incident');
  const latest = selectLatestEvent(events);
  if (!latest) {
    return {
      text: 'Repair latest post: no incidents reported.',
      url: 'https://status.curve.com',
      appearance: 'neutral',
    };
  }
  const beforeUrl = await storedPostUrl(latest);
  const result = await runCurveStatusSync('menu', {
    forceEventKey: latest.key,
    incidentsOnly: true,
  });
  const afterUrl = await storedPostUrl(latest);
  if (result.errors.length > 0 || !afterUrl) {
    return {
      text: 'Repair latest post failed. See app logs.',
      url: afterUrl ?? eventUrl(latest),
      appearance: 'neutral',
    };
  }
  return {
    text: beforeUrl
      ? 'Repair latest post: existing post checked and refreshed.'
      : 'Repair latest post: missing post recreated.',
    url: afterUrl,
    appearance: 'success',
  };
}
