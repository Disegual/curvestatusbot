# Curve Status Bot — Privacy Policy

Last updated: 18 December 2026

Curve Status Bot (`curvestatusbot`) is an unofficial Reddit Devvit
moderator/community app intended for r/CurveCard. It mirrors public Curve
service-status incidents into the subreddit where moderators install it.

## Data the app accesses

The app accesses only the data needed to operate:

- Public incident and, when applicable, scheduled-maintenance data from
  Curve's public status page at `status.curve.com`.
- The installing subreddit name and basic Reddit context needed to create
  and edit incident posts, apply the existing incident-post flair when
  available, check whether a stored post was removed or deleted, and pin,
  unpin, distinguish, undistinguish, lock, or unlock app-created posts
  according to the moderator-controlled settings.
- Moderator status/permissions only to verify that moderator-only menu
  actions are being used by an authorised moderator.
- The app settings chosen by the installing subreddit's moderators.

The app does not request Reddit user OAuth scopes, does not read private
messages or ordinary subreddit posts and comments, and does not collect
personal data from subreddit members. It does not access Curve accounts or
Curve customer data.

## Requests to Curve Status

The app's only external fetch domain is `status.curve.com`. It makes
read-only HTTPS GET requests only to these public, unauthenticated JSON
endpoints:

- `https://status.curve.com/api/v2/incidents.json`, normally checked every
  five minutes and by moderator-only menu actions.
- `https://status.curve.com/api/v2/scheduled-maintenances.json`, only when
  scheduled-maintenance posting is enabled by moderators or a moderator
  explicitly uses the Scheduled maintenances menu action.
  Scheduled-maintenance posting is off by default.

Requests have no body and send no Curve account credentials, API keys,
cookies, personal data, Reddit user data, or user-generated content. The only
custom headers are `Accept: application/json` and a descriptive User-Agent
identifying the app and r/CurveCard.

The app does not scrape HTML, initiate payments, or interact with Curve's
financial services.

## Data the app stores

Per installation, the app stores operational state in Devvit Redis, such as:

- Curve incident and maintenance IDs already seen;
- Reddit post IDs created for those events;
- incident update IDs already included in a post;
- whether an event was part of the first-install baseline or was suppressed
  as a historical resolved event;
- the last known event status and a hash of the rendered Reddit post body,
  used to detect silent Curve edits;
- whether the app has pinned or distinguished a post or locked its
  comments, and whether a post is waiting for the scheduled-maintenance
  announcement window;
- a replacement-post count and state update time;
- bot health state, including last attempt, success, and error times, the
  latest operational error message, and the latest incident name, status,
  and Reddit post URL when available;
- a short-lived lock used to prevent overlapping sync runs.

This state is used only to avoid duplicate posts, edit updates into the
correct Reddit post, apply the configured post state, retry failed work, and
show moderators bot health information. It is not used for advertising,
profiling, or analytics.

## Sharing

The app communicates only with Reddit/Devvit services needed to operate and
with the public Curve Status domain (`status.curve.com`) to read public
service-status data. It does not sell personal data and does not send user
data to advertisers or analytics services.

Incident information copied into Reddit posts is public information from
Curve Status and is attributed and linked to the corresponding official
Curve incident page.

## Retention and removal

Operational state remains while the app is installed so duplicate incident
posts are avoided and existing posts can be updated correctly. Moderators
can disable polling or uninstall the app from their subreddit at any time.
Uninstalling stops future app activity in that subreddit; Reddit and Devvit
control retention or deletion of platform data and app logs under their own
policies. App logs may be available to the app developer through Reddit
Devvit for debugging and may contain operational errors and public incident
identifiers.

## Contact

Questions about the app can be sent to the app developer through Reddit.
