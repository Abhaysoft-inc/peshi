/** Emails people the listings found for them since the last email. */

import { courtName } from './courts/courts.ts';
import { addDays, istToday } from './dates.ts';
import type { Mail, Mailer } from './mail.ts';
import { must, ok, type Db } from './supabase.ts';

export interface AlertListing {
  id: number;
  court: string;
  list_date: string;
  list_title: string;
  url: string;
  item_no: string;
  court_room: string;
  case_text: string;
  parties: string;
  stage: string;
  matter_id: number | null;
  names: string[];
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const longDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export const roomName = (room: string): string => (!room || /court|registrar|chamber|bench|^[ds]b\b/i.test(room) ? room : `Court ${room}`);

export function alertMail(to: string, name: string, listings: AlertListing[], baseUrl: string, today = istToday()): Mail {
  const dates = [...new Set(listings.map((l) => l.list_date))].sort();
  const count = `${listings.length} ${listings.length === 1 ? 'matter' : 'matters'} listed`;
  const [first] = dates;
  const start = first === today ? 'today' : first === addDays(today, 1) ? 'tomorrow' : `on ${longDay(first!)}`;
  const when = dates.length > 1 ? `starting ${start}` : start;

  const lines: string[] = [];
  let html = '';
  for (const date of dates) {
    lines.push(longDay(date).toUpperCase(), '');
    html += `<h2 style="font:500 18px Georgia,serif;margin:28px 0 10px">${longDay(date)}</h2>`;
    for (const l of listings.filter((x) => x.list_date === date)) {
      const where = [courtName(l.court), roomName(l.court_room), `Item ${l.item_no}`].filter(Boolean).join(', ');
      const why = l.matter_id ? '' : `Name match: ${l.names.join(', ')}. It may be another advocate.`;
      const detail = [l.case_text, l.stage, why].filter(Boolean);
      lines.push(where, l.parties, ...detail, l.url, '');
      html += `<div style="border:1px solid #e3e3e3;border-radius:14px;padding:14px 16px;margin:0 0 10px">
<div style="font-weight:600;color:#234a8a">${escape(where)}</div>
<div style="font:500 16px Georgia,serif;margin:6px 0">${escape(l.parties)}</div>
${detail.map((d) => `<div style="color:#4d4d4d">${escape(d)}</div>`).join('\n')}
<div style="margin-top:6px"><a href="${escape(l.url)}" style="color:#346ac0">${/\.pdf$/i.test(l.url) ? `${escape(l.list_title)} (PDF)` : 'Check on the court’s page'}</a></div></div>`;
    }
  }
  const footer = 'Lists can change. Check the court’s own list before you go.';
  const greeting = name ? `${name}, you have ${count} ${when}.` : `You have ${count} ${when}.`;
  return {
    to,
    subject: `${count} ${when}`,
    text: [greeting, '', ...lines, footer, '', `Open Peshi: ${baseUrl}/app`, `Turn these emails off: ${baseUrl}/app#/settings`].join('\n'),
    html: `<div style="font:15px/1.5 Inter,Segoe UI,Arial,sans-serif;color:#0c0c0c;max-width:600px;margin:0 auto;padding:24px">
<div style="font-size:22px;font-weight:800;letter-spacing:-1px">peshi<span style="color:#f4a93c">.</span></div>
<p>${escape(greeting)}</p>${html}
<p style="color:#4d4d4d">${footer}</p>
<p><a href="${baseUrl}/app" style="color:#346ac0">Open Peshi</a> &nbsp; <a href="${baseUrl}/app#/settings" style="color:#6b6b6b">Turn these emails off</a></p></div>`,
  };
}

/** Sends what is waiting, once. Returns how many people could not be emailed. */
export async function sendAlerts(admin: Db, mailer: Mailer, baseUrl: string): Promise<number> {
  const waiting = must(await admin.rpc('pending_alerts', { p_from: istToday() }));
  let failed = 0;
  for (const person of waiting) {
    const all = person.listings as unknown as AlertListing[];
    // Marked before sending, so another copy of the app does not send them too.
    const mark = (ids: number[], at: string | null) => admin.from('listings').update({ notified_at: at }).in('id', ids);
    const mine = new Set(must(await mark(all.map((l) => l.id), new Date().toISOString()).is('notified_at', null).select('id')).map((l) => l.id));
    const listings = all.filter((l) => mine.has(l.id));
    if (listings.length === 0) continue;
    try {
      await mailer.send(alertMail(person.email, person.name, listings, baseUrl));
    } catch (err) {
      ok(await mark([...mine], null));
      failed++;
      console.error('An alert could not be sent', err);
    }
  }
  return failed;
}
