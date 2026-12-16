import assert from 'node:assert/strict';
import test from 'node:test';
import { formatBotHealth } from './health.js';

test('bot health formats success and failure states', () => {
  assert.match(
    formatBotHealth({
      enabled: true,
      fetchOk: true,
      state: {
        lastSuccessAt: '2026-12-16T19:00:00.000Z',
        lastIncidentName: 'Payments are delayed',
        lastIncidentStatus: 'Resolved',
      },
    }),
    /Bot health: OK.*last success 2026-12-16 19:00 UTC.*Resolved — Payments are delayed/
  );
  assert.match(
    formatBotHealth({
      enabled: true,
      fetchOk: false,
      state: { lastError: 'PERMISSION_DENIED: status.curve.com is not allowed' },
    }),
    /Bot health: fetch failed.*last success never.*PERMISSION_DENIED/
  );
});
