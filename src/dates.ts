/** IST is UTC+05:30 all year. Every date in the app is an IST "YYYY-MM-DD". */
const IST_OFFSET_MS = 330 * 60_000;

const istIso = (now: Date) => new Date(now.getTime() + IST_OFFSET_MS).toISOString();

export const istToday = (now = new Date()): string => istIso(now).slice(0, 10);

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** "24-12-2026" or "24.12.2026" as "2026-12-24", or null. */
export function fromDayFirst(text: string): string | null {
  const m = /\b(\d{2})[-./](\d{2})[-./](\d{4})\b/.exec(text);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/**
 * When cause lists are read: morning, for late changes, and evening, once the
 * next day's lists are out.
 */
export const READ_TIMES = ['07:00', '19:30'] as const;

/** The most recent reading that should have happened, e.g. "2026-12-27T19:30". */
export function latestSlot(now = new Date()): string {
  const iso = istIso(now);
  const today = iso.slice(0, 10);
  const due = READ_TIMES.filter((t) => t <= iso.slice(11, 16)).at(-1);
  return due ? `${today}T${due}` : `${addDays(today, -1)}T${READ_TIMES.at(-1)}`;
}
