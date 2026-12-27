/** A person's hearings as a calendar feed (RFC 5545). */

export interface CalendarEvent {
  uid: string;
  date: string;
  title: string;
  detail: string;
  url?: string;
}

const text = (value: string) => value.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

/** Lines are at most 75 bytes; longer ones continue after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let current = '';
  for (const char of line) {
    if (Buffer.byteLength(current + char) > (out.length ? 74 : 75)) {
      out.push(current);
      current = '';
    }
    current += char;
  }
  return [...out, current].join('\r\n ');
}

export function calendarFeed(events: CalendarEvent[], now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const lines = events.flatMap((e) => [
    'BEGIN:VEVENT',
    `UID:${e.uid}@peshi`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${e.date.replaceAll('-', '')}`,
    `SUMMARY:${text(e.title)}`,
    `DESCRIPTION:${text(e.detail)}`,
    ...(e.url ? [`URL:${e.url}`] : []),
    'END:VEVENT',
  ]);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Peshi//EN', 'X-WR-CALNAME:Peshi hearings', ...lines, 'END:VCALENDAR', '']
    .map(fold).join('\r\n');
}
