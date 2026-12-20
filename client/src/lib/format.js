export function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatInputDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

export function formatScore(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return '0';
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export const ZONE_LABELS = {
  warm: 'Warm',
  neutral: 'Neutral',
  draughty: 'Draughty',
};

export const AGE_LABELS = {
  child: 'Child',
  adult: 'Adult',
  senior: 'Senior',
};

export function needsLabel(needs = []) {
  const labels = [];
  if (needs.includes('wheelchair')) labels.push('Wheelchair');
  if (needs.includes('mobility')) labels.push('Mobility needs');
  return labels.join(', ');
}
