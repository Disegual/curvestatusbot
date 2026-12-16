import assert from 'node:assert/strict';
import test from 'node:test';
import { selectLatestEvent } from './latest.js';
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
