# Curve Status Bot — Privacy Policy

Last updated: 16 December 2026

Curve Status Bot is an unofficial Reddit Devvit app that mirrors public
incident information from https://status.curve.com into subreddits whose
moderators install it.

## Data the app accesses

- Public Curve Status incident data from `status.curve.com`.
- The installing subreddit name and basic Reddit context needed to create
  incident posts/comments and run moderator menu actions.
- Moderator status/permissions only to verify that moderator-only menu actions
  are being used by an authorised moderator.

The app does not request Reddit user OAuth scopes, does not read private
messages, and does not collect personal data from subreddit members.

## Data the app stores

Per installation, the app stores operational state in Devvit Redis, such as:

- Curve incident IDs already seen;
- Reddit post IDs created for those incidents;
- incident update IDs already included in a post or published as comments;
- a short-lived lock used to prevent overlapping sync runs.

This state is used only to avoid duplicate posts/comments and to attach updates
to the correct Reddit post.

## Sharing

The app sends requests only to Reddit/Devvit services needed to operate and to
the public Curve Status domain (`status.curve.com`) to read incident data. It
does not sell personal data and does not send user data to advertisers or
analytics services.

## Retention and removal

Operational state remains while the app is installed so duplicate incident
posts are avoided. Moderators can uninstall the app from their subreddit at
any time. App logs may be available to the app developer through Reddit
Devvit for debugging.

## Contact

Questions about the app can be sent to the app developer through Reddit.
