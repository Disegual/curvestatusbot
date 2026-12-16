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

function maintenanceRank(event: CurveEvent): number {
  const status = event.status.toLowerCase();
  if (status === 'in_progress' || status === 'verifying') return 0;
  if (status === 'scheduled') return 1;
  return 2;
}

function scheduledTime(event: CurveEvent): number {
  const time = Date.parse(event.scheduledFor ?? event.startedAt ?? event.createdAt);
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

/**
 * For the moderator maintenance shortcut, prefer work happening now, then the
 * next upcoming scheduled maintenance, then the most recently updated one.
 */
export function selectScheduledMaintenance(
  events: CurveEvent[]
): CurveEvent | undefined {
  return [...events]
    .filter((event) => event.kind === 'maintenance')
    .sort((a, b) => {
      const rank = maintenanceRank(a) - maintenanceRank(b);
      if (rank !== 0) return rank;
      if (maintenanceRank(a) === 1) {
        const bySchedule = scheduledTime(a) - scheduledTime(b);
        if (bySchedule !== 0) return bySchedule;
      }
      return latestActivity(b) - latestActivity(a);
    })[0];
}
