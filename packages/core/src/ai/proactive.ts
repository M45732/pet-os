/**
 * Proactive check-ins (plan 25): opt-in, frequency limit, quiet hours,
 * kill switch. Times are evaluated in the user's time zone.
 */

export interface ProactiveSettings {
  enabled: boolean;
  maxPerDay: number;
  quietStart: string;
  quietEnd: string;
  timezone: string;
  killAgent: boolean;
  killAutonomous: boolean;
}

/** Minimum gap between two check-ins. */
export const PROACTIVE_MIN_GAP_MS = 3 * 60 * 60 * 1000;
/** No check-in while the user chatted within this window. */
export const PROACTIVE_RECENT_CHAT_MS = 60 * 60 * 1000;

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Local wall-clock minutes and date key in `timezone`; falls back to UTC. */
export function localTime(now: Date, timezone: string): { minutes: number; day: string } {
  let tz = timezone;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return {
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    day: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

export function inQuietHours(nowMinutes: number, quietStart: string, quietEnd: string): boolean {
  const s = minutes(quietStart);
  const e = minutes(quietEnd);
  if (s === e) return false;
  return s < e ? nowMinutes >= s && nowMinutes < e : nowMinutes >= s || nowMinutes < e;
}

export type ProactiveDecision =
  | { ok: true }
  | {
      ok: false;
      reason:
        'disabled' | 'kill_switch' | 'quiet_hours' | 'daily_limit' | 'too_soon' | 'recent_chat';
    };

export function canSendProactive(
  settings: ProactiveSettings,
  now: Date,
  sentTimes: readonly Date[],
  lastUserMessageAt: Date | null,
): ProactiveDecision {
  if (!settings.enabled) return { ok: false, reason: 'disabled' };
  if (settings.killAgent || settings.killAutonomous) return { ok: false, reason: 'kill_switch' };
  const local = localTime(now, settings.timezone);
  if (inQuietHours(local.minutes, settings.quietStart, settings.quietEnd))
    return { ok: false, reason: 'quiet_hours' };
  const today = sentTimes.filter((t) => localTime(t, settings.timezone).day === local.day).length;
  if (today >= settings.maxPerDay) return { ok: false, reason: 'daily_limit' };
  const last = sentTimes.reduce<number>((m, t) => Math.max(m, t.getTime()), 0);
  if (last > 0 && now.getTime() - last < PROACTIVE_MIN_GAP_MS)
    return { ok: false, reason: 'too_soon' };
  if (lastUserMessageAt && now.getTime() - lastUserMessageAt.getTime() < PROACTIVE_RECENT_CHAT_MS) {
    return { ok: false, reason: 'recent_chat' };
  }
  return { ok: true };
}
