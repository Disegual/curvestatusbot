export type BotHealthState = {
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastErrorAt?: string;
  lastError?: string;
  lastIncidentName?: string;
  lastIncidentStatus?: string;
  lastPostUrl?: string;
};

function shortTime(value: string | undefined): string {
  if (!value) return 'never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function shorten(value: string, max: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 3).trimEnd()}...`;
}

export function formatBotHealth(input: {
  enabled: boolean;
  fetchOk: boolean;
  state: BotHealthState;
}): string {
  const latest = input.state.lastIncidentName
    ? `${input.state.lastIncidentStatus ?? 'Unknown'} — ${shorten(input.state.lastIncidentName, 55)}`
    : 'none recorded';
  if (input.fetchOk) {
    return `Bot health: OK · polling ${input.enabled ? 'on' : 'off'} · last success ${shortTime(input.state.lastSuccessAt)} · latest: ${latest}`;
  }
  const error = input.state.lastError
    ? shorten(input.state.lastError, 70)
    : 'unknown error';
  return `Bot health: fetch failed · polling ${input.enabled ? 'on' : 'off'} · last success ${shortTime(input.state.lastSuccessAt)} · error: ${error}`;
}
