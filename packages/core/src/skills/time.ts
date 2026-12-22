import type { Recurrence } from '@pet-agent/protocol';

/**
 * Time-zone arithmetic for reminders and schedules (plan 10: scheduled tasks).
 * Uses Intl only (no tz database in core); DST gaps move forward, repeated
 * hours take the first occurrence.
 */

const DAY_MS = 86_400_000;

function partsIn(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  }).formatToParts(new Date(instant));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday,
  };
}

/** True if `timeZone` is a zone Intl knows. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function offsetMs(instant: number, timeZone: string): number {
  const p = partsIn(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The instant at which the wall clock in `timeZone` shows the given local time. */
export function zonedToUtc(
  local: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): Date {
  const naive = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  let guess = naive - offsetMs(naive, timeZone);
  // Second pass settles DST transitions.
  guess = naive - offsetMs(guess, timeZone);
  const back = partsIn(guess, timeZone);
  if (back.hour !== local.hour || back.minute !== local.minute) {
    // Inside a DST gap: the next valid wall-clock time.
    guess = naive - offsetMs(naive - 12 * 3_600_000, timeZone);
  }
  return new Date(guess);
}

/** Parses a tool date-time: with offset as is, without offset as local time in `timeZone`. */
export function parseToolDateTime(value: string, timeZone: string): Date | null {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(
      value,
    );
  if (!m) return null;
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(
    Number,
  ) as [number, number, number, number, number, number];
  // Reject impossible calendar dates (2027-02-31) instead of letting Date roll them over.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (m[7]) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return zonedToUtc({ year, month, day, hour, minute }, timeZone);
}

/** Next due time of a repeating reminder after `due` (same local wall-clock time). */
export function nextRecurrence(due: Date, recurrence: Recurrence, timeZone: string): Date | null {
  if (recurrence === 'none') return null;
  const p = partsIn(due.getTime(), timeZone);
  const step = recurrence === 'daily' ? 1 : 7;
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day) + step * DAY_MS);
  return zonedToUtc(
    {
      year: base.getUTCFullYear(),
      month: base.getUTCMonth() + 1,
      day: base.getUTCDate(),
      hour: p.hour,
      minute: p.minute,
    },
    timeZone,
  );
}

/** Next run of a weekly schedule strictly after `after`. */
export function nextScheduleRun(
  localTime: string,
  weekdays: readonly number[],
  timeZone: string,
  after: Date,
): Date | null {
  const [hour, minute] = localTime.split(':').map(Number) as [number, number];
  if (weekdays.length === 0) return null;
  const today = partsIn(after.getTime(), timeZone);
  const startDay = Date.UTC(today.year, today.month - 1, today.day);
  for (let i = 0; i <= 7; i++) {
    const day = new Date(startDay + i * DAY_MS);
    const weekday = ((today.weekday - 1 + i) % 7) + 1;
    if (!weekdays.includes(weekday)) continue;
    const at = zonedToUtc(
      {
        year: day.getUTCFullYear(),
        month: day.getUTCMonth() + 1,
        day: day.getUTCDate(),
        hour,
        minute,
      },
      timeZone,
    );
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
}

/** "Monday, 2026-12-21, 08:30" in the user's zone, for the Timekeeper tool. */
export function describeNow(now: Date, timeZone: string, locale: 'de' | 'en') {
  const date = new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
  const p = partsIn(now.getTime(), timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    text: date,
    local: `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`,
    timeZone,
  };
}
