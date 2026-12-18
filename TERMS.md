# Curve Status Bot — Terms of Use

Last updated: 18 December 2026

Curve Status Bot (`curvestatusbot`) is an unofficial Reddit Devvit
moderator/community app intended for r/CurveCard. It mirrors public Curve
service-status incidents into the subreddit where moderators install it so
that the community can find attributed incident updates and a direct link to
the official Curve incident page in one place.

## What the app does

- Checks the public Curve Status incidents feed every five minutes using the
  Devvit scheduler, unless moderators disable polling in the app settings.
- Creates one Reddit post for each new incident and edits that same post when
  Curve publishes later updates or silently changes published incident text
  or affected components. It does not add incident-update comments.
- Attributes each post to Curve Status and links directly to the
  corresponding official incident page at `status.curve.com`.
- May pin/sticky and distinguish active incident posts as moderator posts,
  unpin them after resolution, and lock their comments after resolution,
  according to moderator-controlled settings. If an incident reopens, the
  post may be pinned again and its comments unlocked.
- Provides moderator-only menu actions to run a check immediately, view the
  latest incident, view scheduled maintenances, check bot health, and repair
  the latest incident post.
- May post scheduled maintenance events only if moderators enable that
  setting. Scheduled-maintenance posting is off by default; when enabled, a
  maintenance is normally announced 24 hours before its scheduled start and
  updated in the same post.

## Public, read-only Curve Status access

The app's only external fetch domain is `status.curve.com`, Curve's public
service-status page. It makes read-only HTTPS GET requests only to these
public, unauthenticated JSON endpoints:

- `https://status.curve.com/api/v2/incidents.json`
- `https://status.curve.com/api/v2/scheduled-maintenances.json`, only when
  scheduled-maintenance posting is enabled or a moderator explicitly uses
  the Scheduled maintenances menu action

Requests have no body and send no Curve account credentials, API keys,
cookies, personal data, Reddit user data, or user-generated content. The only
custom headers are `Accept: application/json` and a descriptive User-Agent
identifying the app and r/CurveCard.

The app does not scrape HTML, access Curve accounts, initiate payments, or
interact with Curve's financial services. It reads only public
service-status information that Curve publishes for customers.

## No affiliation or guarantee

The app is not affiliated with, endorsed by, or operated by Curve. Incident
information is copied from the public Curve Status page and may be delayed,
incomplete, changed, or unavailable if Curve Status, Reddit, or Devvit is
unavailable. Polling every five minutes also means a Reddit post or edit may
lag the official page.

The app is not a substitute for Curve support, account-specific information,
or checking the official Curve Status page.

## Moderator responsibility

Subreddit moderators who install the app are responsible for deciding whether
automated incident posts are appropriate for their community, configuring
the settings, checking automated posts, and correcting or removing posts if
needed. Moderators may disable polling or uninstall the app at any time.

Historical resolved incidents are suppressed on first install to avoid
retroactive posts. An incident that is still active at first install may be
posted immediately with the updates known at that time.

## Acceptable use

Do not use the app to spam, misrepresent official information, or imply that
a community or post is an official Curve channel. Reddit's rules and the
rules of the installing subreddit continue to apply.

## Availability and changes

The app is provided as-is, without warranty. It may change, stop working, or
be withdrawn if Reddit, Devvit, or Curve Status changes, or if Reddit does
not approve the required fetch-domain exception. These terms may be updated
to describe changes to the app; the date above shows the latest revision.
