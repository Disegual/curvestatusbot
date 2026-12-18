# Curve Status Bot for r/CurveCard

A server-only Devvit Web moderation/community app that mirrors official Curve
Status incidents into the subreddit where it is installed (intended:
r/CurveCard).

- Polls Curve Status every 5 minutes using the Devvit scheduler.
- Creates **one Reddit post per new incident**, pins/stickies and distinguishes it as a moderator post, then unpins it and
  locks comments automatically once the incident is resolved. The post includes a
  **“This incident affected: …”** line listing the affected Curve components.
- Uses the legacy r/CurveCard post format: title
  `Curve Status Update: {incident title}`, the existing
  `⚡Service Update` flair when available, and update blocks in the form
  `{Mon DD} , {HH:MM} UTC` followed by `{Status} - {message}`.
- Edits that same post when later official incident updates arrive. Updates
  are shown in chronological order in the post body, separated by Reddit
  Markdown horizontal rules (`***`) with blank lines around them.
- Ends the post with `via Curve Status - Incident History` and the direct
  official incident URL on the next line.
- Stores incident-to-post mapping and published update IDs in Devvit Redis for
  deduplication.
- Runs entirely on Reddit's Devvit infrastructure. No VPS or always-on home
  computer is required.
- Posts are created and edited as the app account, not as a moderator or
  ordinary user. The app does not add update comments.

The app is published as unlisted; the latest functional update is **v1.0.0**.
It has been playtested in a private test subreddit, but it has not yet been
installed in r/CurveCard.
Live fetching is currently blocked because Reddit rejected the
`status.curve.com` fetch-domain exception on 18 December 2026 without showing
a reason in Developer Settings. Approval is still required before live
fetching or installation in r/CurveCard.

## Fetch Domains

### `status.curve.com`

`status.curve.com` is Curve's public service-status page. This unofficial
moderator/community app needs read-only access to that single domain so it can
mirror public Curve incidents into r/CurveCard without moderators having to
create and update incident posts manually.

The app makes HTTPS GET requests only to these public, unauthenticated JSON
endpoints:

- `https://status.curve.com/api/v2/incidents.json` — checked by the Devvit
  scheduler once every five minutes and by moderator-only menu actions.
- `https://status.curve.com/api/v2/scheduled-maintenances.json` — checked only
  when scheduled-maintenance posting is enabled by moderators, or when a
  moderator explicitly uses the **Scheduled maintenances** menu action.
  Scheduled-maintenance posting is off by default.

Requests have no body. The app sends no Curve account credentials, API keys,
cookies, personal data, Reddit user data, or user-generated content. The only
custom headers are `Accept: application/json` and a descriptive User-Agent
identifying the app and r/CurveCard.

The app does not scrape HTML, access Curve accounts, initiate payments, or
interact with Curve's financial services. It reads only public service-status
information already published by Curve for customers. The response is used
solely to create one Reddit post per new incident and edit that post when
Curve publishes later updates. Each post attributes the source to Curve Status
and links directly to the corresponding official Curve incident page. The app
is not affiliated with, endorsed by, or operated by Curve.

Historical resolved incidents are suppressed on first install to avoid
retroactive posts. Redis state and a short sync lock prevent duplicate posts.
If fetching or parsing fails, the app creates and edits nothing and retries on
a later scheduled poll.

## Terms and privacy

- [Terms of Use](TERMS.md)
- [Privacy Policy](PRIVACY.md)

## Permissions

Declared in `devvit.json`:

- `redis`: per-installation deduplication state and a short sync lock.
- `reddit` with moderator scope: create and edit the incident post as the app,
  check whether a stored post was removed/deleted, apply the legacy post flair,
  and verify the moderator menu action.
- `http` for `status.curve.com` only: read the public status JSON above.

No `reddit.asUser` permission is requested.

## Baseline behaviour (first install)

Install/upgrade triggers return immediately; the first successful scheduled
(or manual menu) sync is a baseline:

- Historical resolved/postmortem/completed incidents are recorded as seen and
  **do not** create retroactive Reddit posts. A later postmortem update to one
  of those suppressed historical incidents also stays silent.
- An incident that is still active at first install
  (investigating/identified/monitoring, or an enabled maintenance that is
  scheduled/in progress/verifying) **does** get one post immediately, because
  it is current community-relevant information. All updates known at that
  moment are included in the post body.
- After baseline, every newly seen incident gets one post, even if it was
  created and resolved between two 5-minute polls. Updates already known at
  post creation are included in the body; later updates edit the same post.

If the first fetch fails (for example because the fetch domain is still under
review), no baseline is marked and the next scheduled poll retries.

## Deduplication, retries, and deleted posts

- A Redis lock with a 4-minute expiry prevents overlapping scheduler/menu runs
  from posting twice.
- State is saved after each successful post creation and post edit. A failed
  edit remains unpublished and is retried on the next poll.
- Network/API-shape failures happen before any Reddit mutation, are logged,
  and are retried by the next cron tick.
- If editing fails and the stored post is verified removed/deleted, the app
  creates one replacement post containing the full known update history and
  stores the new post ID. Transient/unknown errors do not trigger replacement.

## Settings

Moderators can configure these per installation:

- **Enable Curve Status polling** — default on.
- **Also post scheduled maintenances** — default off. When enabled, a
  maintenance is announced 24 hours before its scheduled start.
- **Lock comments when resolved** — default on.
- **Distinguish incident posts** — default on.
- **Pin incident posts** — default on. Active posts are pinned and resolved
  posts are unpinned.

There are also moderator-only subreddit menu actions:

- **Check Curve Status now** — run a manual sync/test immediately.
- **Show latest Curve Status** — fetch Curve Status now, show a toast with the
  current unresolved incident (or the most recently updated resolved incident
  if none is active), and open its official incident page.
- **Bot health check** — run a live Curve Status fetch and show polling state,
  last successful sync time, latest incident, or the latest fetch error. It
  opens the latest Reddit incident post when one exists.
- **Repair latest post** — refresh the latest incident post, or recreate it
  with the full update history if it is missing, removed, or deleted.
- **Scheduled maintenances** — fetch scheduled maintenances now and open the
  maintenance happening now, the next upcoming one, or the most recently
  updated one. If the app already created a Reddit post for it, the action
  opens that Reddit post; otherwise it opens the official Curve page. This
  shortcut works even when automatic maintenance posting is disabled.

## Local development

Requirements: Node.js 24+.

```bash
npm install
npm test
```

`npm test` runs TypeScript typechecking, ESLint, unit tests, and the Vite
Devvit build. Unit tests use fixtures/fakes only; they do not contact Reddit
or Curve.

Useful scripts:

```bash
npm run build       # build dist/server/index.cjs
npm run dev         # devvit playtest (requires Reddit login)
npm run deploy      # test + devvit upload (requires login)
npm run launch      # devvit publish / review submission
```

## Go-live checklist

1. Use the existing Devvit app `curvestatusbot`
   (https://developers.reddit.com/apps/curvestatusbot); do not register a
   second app for this bot.
2. Log in with the Reddit account that owns the app (`npx devvit login`).
   The account owner can authorize from an iPhone browser if prompted; the
   code/build/upload commands run on the development computer.
3. Playtest the existing app in a private test subreddit first.
   Verify the live Curve JSON shape, baseline behaviour, post/edit format,
   and logs there.
4. Upload/publish for Reddit review. The `status.curve.com` fetch domain and
   app must be approved before live external fetching/installation in
   r/CurveCard. If the Developer Portal asks for terms/privacy URLs because of
   the HTTP permission, provide public URLs before submitting.
5. A moderator of r/CurveCard installs the approved app in r/CurveCard and
   checks the lock, distinguish, and pin settings.
6. Immediately after installation, check the app logs and the subreddit:
   historical resolved incidents should not appear; an already-active incident
   may create one current post. Use **Check Curve Status now** only if a manual
   verification is needed.

## Known assumptions and limits

- The public Curve page was verified visually, but the JSON endpoint itself
  could not be fetched with the read-only tools available during local build.
  The parser therefore treats the documented Statuspage shape defensively:
  optional fields may be missing, unknown fields are ignored, and a payload
  without `incidents[]` fails safely without posting. Confirm the endpoint in
  playtest before installing in r/CurveCard.
- Polling is every 5 minutes, so a Reddit post or edit can lag Curve Status by
  up to about 5 minutes plus platform scheduling delay.
- Only incidents returned by the public incidents endpoint are mirrored.
  Silent Curve edits to update text or affected components are detected by
  comparing the rendered post body and are edited into the existing post.
- Pin, distinguish, and lock behaviour can be toggled in the app settings.
  With the defaults, incident posts are pinned/stickied and
  moderator-distinguished when created; after resolution they are unpinned
  and comments are locked automatically. If Curve reopens the incident as
  active, the post is pinned again and comments are unlocked.

## Changelog

### v1.0.0 — 2026-12-16

- Silent Curve edits to existing update text or affected components now
  refresh the existing Reddit post.
- Scheduled maintenances, when enabled, are announced 24 hours before their
  scheduled start.
- Added the moderator-only **Repair latest post** menu action to refresh or
  recreate the latest incident post.
- Removed flair fields from the app settings and added toggles for locking
  comments when resolved, distinguishing incident posts, and pinning incident
  posts.

### v0.0.11 — 2026-12-16

- Incident posts are now unpinned automatically after resolution and pinned
  again if Curve reopens the incident.
- Added the moderator-only **Bot health check** subreddit menu action, showing
  live fetch health, polling state, last successful sync, latest incident, or
  the latest fetch error.

### v0.0.10 — 2026-12-16

- Added the app profile icon: a white exclamation mark in a dark circle with
  a red ring.

### v0.0.9 — 2026-12-16

- Added the moderator-only **Scheduled maintenances** subreddit menu action.
  It recalls the maintenance happening now, the next upcoming maintenance, or
  the most recently updated one, opening its Reddit post when one exists and
  otherwise the official Curve page.

### v0.0.8 — 2026-12-16

- Incident posts are now pinned/stickied and moderator-distinguished
  automatically when created.
- Comments are locked automatically once an incident is resolved, and
  unlocked again if Curve reopens it as active.
- Pin/distinguish/lock failures are retried on later polls without duplicating the post.

### v0.0.7 — 2026-12-16

- Changed incident posts to the legacy r/CurveCard format:
  `Curve Status Update: {incident title}`.
- Update blocks now use `{Mon DD} , {HH:MM} UTC` followed by
  `{Status} - {message}`, with later updates edited into the same post and
  separated by `***`.
- Posts now end with `via Curve Status - Incident History` and the direct
  official incident URL.
- The app now automatically uses the existing `⚡Service Update` post flair
  template when available, unless moderators configure an override.

### v0.0.6 — 2026-12-16

- Bug fix.

### v0.0.5 — 2026-12-16

- Bug fix.

### v0.0.4 — 2026-12-16

- Added a **“This incident affected: …”** line to incident posts, listing the
  affected Curve components in sentence form.

### v0.0.3 — 2026-12-16

- Incident updates now **edit the original Reddit post** instead of being
  added as comments.
- Updates in the post body use Reddit Markdown, with bold status/date headings
  and blank lines around a `***` horizontal rule between updates.
- Confirmed that both subreddit menu commands are moderator-only in
  `devvit.json` and are checked again server-side for moderator post
  permissions.
- Updated the README, Terms of Use, and Privacy Policy to describe post edits
  instead of update comments.
- Published as an unlisted Devvit app and synchronized to GitHub.

### v0.0.2 — 2026-12-16

- First unlisted Devvit publication.
- Added the public GitHub repository, Terms of Use, and Privacy Policy links
  required for the HTTP fetch permission.
- At this version, later incident updates were still added as comments. This
  behaviour was replaced in v0.0.3.

### Playtest versions v0.0.1.x — 2026-12-16

- Added moderator-only subreddit menu actions:
  - **Check Curve Status now**
  - **Show latest Curve Status**
- Incident posts and menu actions link directly to the official incident page
  at `https://status.curve.com/incidents/<incident-id>`.
- Added baseline handling so historical resolved incidents do not create
  retroactive posts, while an already-active incident can create one current
  post.
- Added Redis deduplication, a sync lock, retry behaviour, replacement-post
  handling for deleted/removed stored posts, optional post/resolved flair,
  and optional scheduled-maintenance mirroring (off by default).
- Playtested in the private `r/curvestatusbot_dev` subreddit. Live fetching
  remained blocked pending Reddit approval of the `status.curve.com` domain.

### Initial local version — 2026-12-16

- Built the server-only Devvit app with 5-minute Curve Status polling.
- Added one-post-per-incident mirroring, defensive Statuspage JSON parsing,
  direct official incident links, and local unit tests.
