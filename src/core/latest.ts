import { isResolvedStatus } from './statuspage.js';
import type { CurveEvent } from './types.js';

function latestActivity(event: CurveEvent): number {
  const values = [
    event.createdAt,
    event.startedAt,
    event.resolvedAt,
    ...event.updates.flatMap((update) => [update.createdAt, update.displayAt]),
  ];
  return Math.max(
    ...values.map((value) => {
      const time = value ? Date.parse(value) : Number.NaN;
      return Number.isNaN(time) ? 0 : time;
    })
  );
}

/**
 * The status a moderator usually wants first is an unresolved incident.
 * If everything is resolved, fall back to the most recently updated event.
 */
export function selectLatestEvent(
  events: CurveEvent[]
): CurveEvent | undefined {
  return [...events].sort((a, b) => {
    const aResolved = isResolvedStatus(a.status);
    const bResolved = isResolvedStatus(b.status);
    if (aResolved !== bResolved) return aResolved ? 1 : -1;
    return latestActivity(b) - latestActivity(a);
  })[0];
}
