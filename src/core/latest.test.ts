import assert from 'node:assert/strict';
import test from 'node:test';
import {
  selectLatestEvent,
  selectScheduledMaintenance,
} from './latest.js';
import type { CurveEvent } from './types.js';

function event(partial: Partial<CurveEvent>): CurveEvent {
  return {
    key: 'incident:x',
    sourceId: 'x',
    kind: 'incident',
    name: 'Example',
    status: 'resolved',
    createdAt: '2026-12-01T10:00:00Z',
    components: [],
    updates: [],
    ...partial,
  };
}

test('latest status prefers an unresolved incident over a newer resolved one', () => {
  const active = event({
    sourceId: 'active',
    status: 'investigating',
    createdAt: '2026-12-01T10:00:00Z',
  });
  const resolved = event({
    sourceId: 'resolved',
    status: 'resolved',
    createdAt: '2026-12-10T10:00:00Z',
  });
  assert.equal(selectLatestEvent([resolved, active])?.sourceId, 'active');
});

test('latest status falls back to the most recently updated resolved incident', () => {
  const older = event({ sourceId: 'older', createdAt: '2026-12-01T10:00:00Z' });
  const newer = event({
    sourceId: 'newer',
    createdAt: '2026-12-02T10:00:00Z',
    updates: [
      {
        id: 'u1',
        status: 'resolved',
        body: 'Fixed',
        createdAt: '2026-12-11T10:00:00Z',
      },
    ],
  });
  assert.equal(selectLatestEvent([older, newer])?.sourceId, 'newer');
});

test('scheduled maintenance shortcut prefers in-progress, then next scheduled', () => {
  const completed = event({
    key: 'maintenance:done',
    sourceId: 'done',
    kind: 'maintenance',
    status: 'completed',
    createdAt: '2026-12-15T10:00:00Z',
  });
  const later = event({
    key: 'maintenance:later',
    sourceId: 'later',
    kind: 'maintenance',
    status: 'scheduled',
    scheduledFor: '2026-12-20T10:00:00Z',
  });
  const next = event({
    key: 'maintenance:next',
    sourceId: 'next',
    kind: 'maintenance',
    status: 'scheduled',
    scheduledFor: '2026-12-18T10:00:00Z',
  });
  assert.equal(
    selectScheduledMaintenance([completed, later, next])?.sourceId,
    'next'
  );
  const inProgress = event({
    key: 'maintenance:now',
    sourceId: 'now',
    kind: 'maintenance',
    status: 'in_progress',
    scheduledFor: '2026-12-17T10:00:00Z',
  });
  assert.equal(
    selectScheduledMaintenance([completed, next, inProgress])?.sourceId,
    'now'
  );
});
