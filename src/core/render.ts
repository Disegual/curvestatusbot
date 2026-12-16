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
  const title = `Curve Status Update: ${sanitizeRedditText(event.name).replace(/\s+/g, ' ')}`;
  return title.length <= 300 ? title : `${title.slice(0, 297).trimEnd()}...`;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatOldPostDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()} , ${hours}:${minutes} UTC`;
}

function renderUpdateBlock(update: CurveUpdate): string {
  const when = formatOldPostDate(update.displayAt ?? update.createdAt);
  const message = `${statusLabel(update.status)} - ${sanitizeRedditText(update.body)}`;
  return when ? `${when}\n\n${message}` : message;
}

export function renderPostBody(
  event: CurveEvent,
  includedUpdates: CurveUpdate[]
): string {
  const sections: string[] = [];

  if (includedUpdates.length > 0) {
    sections.push(includedUpdates.map(renderUpdateBlock).join('\n\n***\n\n'));
  } else {
    const when = formatOldPostDate(event.startedAt ?? event.createdAt);
    const message = `${statusLabel(event.status)} - ${sanitizeRedditText(event.name)}`;
    sections.push(when ? `${when}\n\n${message}` : message);
  }

  const affected = [
    ...new Set(
      event.components
        .map((component) => sanitizeRedditText(component.name))
        .filter(Boolean)
    ),
  ];
  if (affected.length > 0) {
    const affectedList =
      affected.length === 1
        ? affected[0]
        : affected.length === 2
          ? `${affected[0]} and ${affected[1]}`
          : `${affected.slice(0, -1).join(', ')}, and ${affected.at(-1)}`;
    sections.push(
      event.kind === 'maintenance'
        ? `This maintenance affected: ${affectedList}.`
        : `This incident affected: ${affectedList}.`
    );
  }

  sections.push(`via Curve Status - Incident History\n${eventUrl(event)}`);
  return sections.join('\n\n');
}
