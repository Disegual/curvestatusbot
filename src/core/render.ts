import { isResolvedStatus } from './statuspage.js';
import type { CurveEvent, CurveUpdate } from './types.js';

const OFFICIAL_STATUS_URL = 'https://status.curve.com';

export function statusLabel(status: string): string {
  return status
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatUtc(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

/** Keep Curve's wording, but avoid accidental Reddit mentions/headings/HTML. */
export function sanitizeRedditText(value: string): string {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/\b([ur])\//gi, '$1\\/')
    .split('\n')
    .map((line) => line.replace(/^(\s*)#/, '$1\\#'))
    .join('\n')
    .trim();
}

export function eventUrl(event: CurveEvent): string {
  // Curve's canonical incident pages live under /incidents/<id>. Prefer that
  // direct link over Statuspage's shortlink or the status-page home page.
  if (/^[A-Za-z0-9_-]+$/.test(event.sourceId)) {
    return `${OFFICIAL_STATUS_URL}/incidents/${encodeURIComponent(event.sourceId)}`;
  }
  if (event.shortlink?.startsWith('https://')) return event.shortlink;
  return OFFICIAL_STATUS_URL;
}

export function renderTitle(event: CurveEvent): string {
  const kind = event.kind === 'maintenance' ? 'Scheduled maintenance' : 'Incident';
  const prefix = isResolvedStatus(event.status)
    ? `[Curve Status] Resolved: `
    : `[Curve Status] ${kind}: `;
  const title = `${prefix}${sanitizeRedditText(event.name).replace(/\s+/g, ' ')}`;
  return title.length <= 300 ? title : `${title.slice(0, 297).trimEnd()}...`;
}

function renderUpdateBlock(update: CurveUpdate): string {
  const when = formatUtc(update.displayAt ?? update.createdAt);
  const heading = when
    ? `**${statusLabel(update.status)} — ${when}**`
    : `**${statusLabel(update.status)}**`;
  return `${heading}\n\n${sanitizeRedditText(update.body)}`;
}

export function renderPostBody(
  event: CurveEvent,
  includedUpdates: CurveUpdate[]
): string {
  const lines: string[] = [];
  lines.push(
    event.kind === 'maintenance'
      ? 'Curve has published a scheduled maintenance event on its official status page.'
      : 'Curve has reported an incident on its official status page.'
  );
  lines.push('');
  lines.push(`- **Status:** ${statusLabel(event.status)}`);
  if (event.impact) lines.push(`- **Impact:** ${statusLabel(event.impact)}`);
  const started = formatUtc(event.startedAt ?? event.createdAt);
  if (started) lines.push(`- **Started:** ${started}`);
  const scheduledFor = formatUtc(event.scheduledFor);
  if (scheduledFor) lines.push(`- **Scheduled for:** ${scheduledFor}`);
  const scheduledUntil = formatUtc(event.scheduledUntil);
  if (scheduledUntil) lines.push(`- **Scheduled until:** ${scheduledUntil}`);
  const resolved = formatUtc(event.resolvedAt);
  if (resolved) lines.push(`- **Resolved:** ${resolved}`);
  if (event.components.length > 0) {
    const components = event.components
      .map((component) =>
        component.status
          ? `${sanitizeRedditText(component.name)} (${statusLabel(component.status)})`
          : sanitizeRedditText(component.name)
      )
      .join(', ');
    lines.push(`- **Affected services:** ${components}`);
  }
  lines.push(`- **Official incident page:** ${eventUrl(event)}`);
  lines.push('');

  if (includedUpdates.length > 0) {
    lines.push(includedUpdates.length === 1 ? '## Update' : '## Updates so far');
    lines.push('');
    lines.push(includedUpdates.map(renderUpdateBlock).join('\n\n---\n\n'));
    lines.push('');
  }

  lines.push(
    'New official updates will be added as comments on this post. This is an automated mirror of Curve Status and is not a substitute for Curve support.'
  );
  return lines.join('\n');
}

export function renderUpdateComment(
  event: CurveEvent,
  update: CurveUpdate
): string {
  const resolvedNote = isResolvedStatus(update.status)
    ? '\n\nThis incident is now marked as resolved on Curve Status.'
    : '';
  return `## Curve Status update\n\n${renderUpdateBlock(update)}${resolvedNote}\n\nOfficial incident page: ${eventUrl(event)}`;
}
