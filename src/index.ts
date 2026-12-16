import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  context,
  createServer,
  getServerPort,
  reddit,
  runWithContext,
  type TaskRequest,
  type TaskResponse,
} from '@devvit/web/server';
import type {
  MenuItemRequest,
  OnAppInstallRequest,
  OnAppUpgradeRequest,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared';
import {
  getBotHealth,
  getLatestCurveStatus,
  getScheduledMaintenance,
  repairLatestPost,
  runCurveStatusSync,
} from './server/curve-status.js';

async function runSafely(
  source: 'install' | 'upgrade' | 'scheduler' | 'menu'
): Promise<Awaited<ReturnType<typeof runCurveStatusSync>> | undefined> {
  try {
    return await runCurveStatusSync(source);
  } catch (error) {
    // The next 5-minute cron tick is the retry mechanism. Returning success to
    // Devvit avoids platform retry storms while logs retain the real error.
    console.error(`[curve-status] ${source} sync failed`, error);
    return undefined;
  }
}

async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const body = Buffer.concat(chunks).toString('utf8');
  return (body ? JSON.parse(body) : {}) as T;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

type Respond = (status: number, body: unknown) => Promise<void>;

async function hasModeratorPostPermission(): Promise<boolean> {
  // Menu items are moderator-only in devvit.json; verify again server-side.
  const [user, subreddit] = await Promise.all([
    reddit.getCurrentUser(),
    reddit.getCurrentSubreddit(),
  ]);
  const permissions = user
    ? await user.getModPermissionsForSubreddit(subreddit.name)
    : [];
  return permissions.includes('all') || permissions.includes('posts');
}

async function handleMenu(respond: Respond): Promise<void> {
  if (!(await hasModeratorPostPermission())) {
    await respond(200, {
      showToast: {
        text: 'You need moderator post permissions to run this check.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
    return;
  }

  const result = await runSafely('menu');
  const text = !result
    ? 'Curve Status check failed. See app logs; the next scheduled check will retry.'
    : !result.enabled
      ? 'Curve Status polling is disabled in the app settings.'
      : result.skippedLocked
        ? 'A Curve Status check is already running.'
        : `Curve Status checked: ${result.postsCreated} post(s) created, ${result.postsUpdated} post(s) updated, ${result.errors.length} error(s).`;

  await respond(200, {
    showToast: {
      text,
      appearance: result && result.errors.length === 0 ? 'success' : 'neutral',
    },
  } satisfies UiResponse);
}

async function handleLatestStatusMenu(respond: Respond): Promise<void> {
  if (!(await hasModeratorPostPermission())) {
    await respond(200, {
      showToast: {
        text: 'You need moderator post permissions to view Curve Status.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
    return;
  }
  try {
    const latest = await getLatestCurveStatus();
    await respond(200, {
      showToast: { text: latest.text, appearance: latest.appearance },
      navigateTo: latest.url,
    } satisfies UiResponse);
  } catch (error) {
    console.error('[curve-status] Latest-status menu failed', error);
    await respond(200, {
      showToast: {
        text: 'Could not fetch Curve Status right now. See app logs.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
  }
}

async function handleScheduledMaintenancesMenu(
  respond: Respond
): Promise<void> {
  if (!(await hasModeratorPostPermission())) {
    await respond(200, {
      showToast: {
        text: 'You need moderator post permissions to view scheduled maintenances.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
    return;
  }
  try {
    const maintenance = await getScheduledMaintenance();
    await respond(200, {
      showToast: {
        text: maintenance.text,
        appearance: maintenance.appearance,
      },
      navigateTo: maintenance.url,
    } satisfies UiResponse);
  } catch (error) {
    console.error('[curve-status] Scheduled-maintenances menu failed', error);
    await respond(200, {
      showToast: {
        text: 'Could not fetch scheduled maintenances right now. See app logs.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
  }
}

async function handleBotHealthMenu(respond: Respond): Promise<void> {
  if (!(await hasModeratorPostPermission())) {
    await respond(200, {
      showToast: {
        text: 'You need moderator post permissions to view bot health.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
    return;
  }
  try {
    const health = await getBotHealth();
    await respond(200, {
      showToast: { text: health.text, appearance: health.appearance },
      navigateTo: health.url,
    } satisfies UiResponse);
  } catch (error) {
    console.error('[curve-status] Bot health menu failed', error);
    await respond(200, {
      showToast: {
        text: 'Bot health check failed. See app logs.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
  }
}

async function handleRepairLatestPostMenu(respond: Respond): Promise<void> {
  if (!(await hasModeratorPostPermission())) {
    await respond(200, {
      showToast: {
        text: 'You need moderator post permissions to repair the latest post.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
    return;
  }
  try {
    const repair = await repairLatestPost();
    await respond(200, {
      showToast: { text: repair.text, appearance: repair.appearance },
      navigateTo: repair.url,
    } satisfies UiResponse);
  } catch (error) {
    console.error('[curve-status] Repair-latest-post menu failed', error);
    await respond(200, {
      showToast: {
        text: 'Repair latest post failed. See app logs.',
        appearance: 'neutral',
      },
    } satisfies UiResponse);
  }
}

const server = createServer(async (req, res) => {
  // Devvit's request context can be lost across the request-body stream in
  // the playtest runtime. Capture it before reading the body and restore it
  // when ending the response, whose platform hooks also read the context.
  let requestContext: typeof context | undefined;
  try {
    requestContext = { ...context };
  } catch (error) {
    console.error('[curve-status] No Devvit context at request start', error);
  }
  const respond: Respond = async (status, body) => {
    if (requestContext) {
      await runWithContext(requestContext, async () => {
        sendJson(res, status, body);
      });
    } else {
      sendJson(res, status, body);
    }
  };
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method !== 'POST') {
      await respond(405, { error: 'Method not allowed' });
      return;
    }

    switch (url.pathname) {
      case '/internal/triggers/on-app-install': {
        const input = await readJson<OnAppInstallRequest>(req);
        console.log(
          `[curve-status] Installed in r/${input.subreddit?.name ?? 'unknown'}; baseline sync deferred to scheduler`
        );
        await respond(200, { status: 'success' } satisfies TriggerResponse);
        return;
      }
      case '/internal/triggers/on-app-upgrade': {
        const input = await readJson<OnAppUpgradeRequest>(req);
        console.log(
          `[curve-status] Upgraded in r/${input.subreddit?.name ?? 'unknown'}; sync deferred to scheduler`
        );
        await respond(200, { status: 'success' } satisfies TriggerResponse);
        return;
      }
      case '/internal/scheduler/curve-status-poll': {
        const input = await readJson<TaskRequest>(req);
        console.log(`[curve-status] Scheduled task: ${input.name}`);
        if (requestContext) {
          await runWithContext(requestContext, async () => runSafely('scheduler'));
        } else {
          await runSafely('scheduler');
        }
        await respond(200, {} satisfies TaskResponse);
        return;
      }
      case '/internal/menu/check-curve-status': {
        await readJson<MenuItemRequest>(req);
        if (requestContext) {
          await runWithContext(requestContext, async () => handleMenu(respond));
        } else {
          await handleMenu(respond);
        }
        return;
      }
      case '/internal/menu/latest-curve-status': {
        await readJson<MenuItemRequest>(req);
        if (requestContext) {
          await runWithContext(requestContext, async () =>
            handleLatestStatusMenu(respond)
          );
        } else {
          await handleLatestStatusMenu(respond);
        }
        return;
      }
      case '/internal/menu/scheduled-maintenances': {
        await readJson<MenuItemRequest>(req);
        if (requestContext) {
          await runWithContext(requestContext, async () =>
            handleScheduledMaintenancesMenu(respond)
          );
        } else {
          await handleScheduledMaintenancesMenu(respond);
        }
        return;
      }
      case '/internal/menu/bot-health-check': {
        await readJson<MenuItemRequest>(req);
        if (requestContext) {
          await runWithContext(requestContext, async () =>
            handleBotHealthMenu(respond)
          );
        } else {
          await handleBotHealthMenu(respond);
        }
        return;
      }
      case '/internal/menu/repair-latest-post': {
        await readJson<MenuItemRequest>(req);
        if (requestContext) {
          await runWithContext(requestContext, async () =>
            handleRepairLatestPostMenu(respond)
          );
        } else {
          await handleRepairLatestPostMenu(respond);
        }
        return;
      }
      default:
        await respond(404, { error: 'Not found' });
    }
  } catch (error) {
    console.error('[curve-status] Request failed', error);
    if (!res.headersSent) {
      await respond(500, { error: 'Internal server error' });
    } else {
      res.end();
    }
  }
});

server.listen(getServerPort());
