import type {
  CurveComponent,
  CurveEvent,
  CurveEventKind,
  CurveUpdate,
} from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseComponents(value: unknown): CurveComponent[] {
  const components: CurveComponent[] = [];
  for (const item of asArray(value)) {
    if (typeof item === 'string' && item.trim()) {
      components.push({ name: item.trim() });
      continue;
    }
    if (!isRecord(item)) continue;
    const name = asString(item.name);
    if (!name) continue;
    const status = asString(item.status);
    components.push(status ? { name, status } : { name });
  }
  return components;
}

function parseUpdates(value: unknown): CurveUpdate[] {
  const updates: CurveUpdate[] = [];
  for (const item of asArray(value)) {
    if (!isRecord(item)) continue;
    const id = asString(item.id);
    const body = asString(item.body);
    const createdAt =
      asString(item.created_at) ?? asString(item.display_at) ?? '';
    if (!id || !body) continue;
    const displayAt = asString(item.display_at);
    updates.push({
      id,
      status: asString(item.status) ?? 'update',
      body,
      createdAt,
      ...(displayAt ? { displayAt } : {}),
    });
  }
  return updates.sort((a, b) => {
    const aTime = Date.parse(a.displayAt ?? a.createdAt);
    const bTime = Date.parse(b.displayAt ?? b.createdAt);
    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
      return aTime - bTime;
    }
    return a.id.localeCompare(b.id);
  });
}

function parseEvent(
  value: unknown,
  kind: CurveEventKind
): CurveEvent | undefined {
  if (!isRecord(value)) return undefined;
  const sourceId = asString(value.id);
  const name = asString(value.name);
  if (!sourceId || !name) return undefined;

  const impact = asString(value.impact);
  const startedAt = asString(value.started_at);
  const resolvedAt = asString(value.resolved_at);
  const scheduledFor = asString(value.scheduled_for);
  const scheduledUntil = asString(value.scheduled_until);
  const shortlink = asString(value.shortlink);

  return {
    key: `${kind}:${sourceId}`,
    sourceId,
    kind,
    name,
    status: asString(value.status) ?? 'unknown',
    createdAt:
      asString(value.created_at) ?? startedAt ?? scheduledFor ?? '',
    components: parseComponents(value.components),
    updates: parseUpdates(value.incident_updates),
    ...(impact ? { impact } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(resolvedAt ? { resolvedAt } : {}),
    ...(scheduledFor ? { scheduledFor } : {}),
    ...(scheduledUntil ? { scheduledUntil } : {}),
    ...(shortlink ? { shortlink } : {}),
  };
}

/**
 * Defensive parser for the public Atlassian Statuspage JSON shape.
 * Unknown/missing optional fields are ignored instead of failing the poll.
 */
export function parseStatuspagePayload(
  payload: unknown,
  kind: CurveEventKind
): CurveEvent[] {
  if (!isRecord(payload)) {
    throw new Error('Curve Status response was not a JSON object');
  }
  const field = kind === 'incident' ? 'incidents' : 'scheduled_maintenances';
  const rawEvents = payload[field];
  if (!Array.isArray(rawEvents)) {
    throw new Error(`Curve Status response did not contain ${field}[]`);
  }
  return rawEvents
    .map((event) => parseEvent(event, kind))
    .filter((event): event is CurveEvent => event !== undefined)
    .sort((a, b) => {
      const aTime = Date.parse(a.createdAt);
      const bTime = Date.parse(b.createdAt);
      if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
        return aTime - bTime;
      }
      return a.key.localeCompare(b.key);
    });
}

export function isResolvedStatus(status: string): boolean {
  return ['resolved', 'postmortem', 'completed'].includes(
    status.toLowerCase()
  );
}

export function isActiveStatus(status: string): boolean {
  return [
    'investigating',
    'identified',
    'monitoring',
    'scheduled',
    'in_progress',
    'verifying',
  ].includes(status.toLowerCase());
}
