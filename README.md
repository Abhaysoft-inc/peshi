# Peshi

Peshi (पेशी, a court hearing) tells advocates when they are on a court's list, and keeps their orders.

- **Listings:** reads each court's cause lists every morning and evening and matches them to people's case numbers and names. One email per new listing, and again if the item or court changes.
- **Orders:** shows the captcha of the High Courts portal (hcservices.ecourts.gov.in), the person types it, and Peshi lists the orders to open or save. It needs the case's CNR.
- **Cases:** notes, a next date, saved orders and every past listing. An archive for finished ones.
- **Calendar:** a private link to subscribe to from any calendar app.

It does not solve captchas and does not show live display boards.

| Court | Cause lists | Orders |
|---|---|---|
| Supreme Court | Yes | No |
| 24 High Courts, with their benches | Yes | Yes |
| Rajasthan High Court, Jodhpur | No: the court asks for a captcha | Yes |
| Himachal Pradesh High Court | No: its site does not open them | Yes |
| District courts, tribunals | No | No |

## Run it

Needs Node.js 24.22 or newer and a Supabase project.

1. Copy `.env.example` to `.env` and fill in the project's address and keys.
2. Set up the project, once: `npx supabase login`, `npx supabase link`, then `npx supabase db push --remote` and `npx supabase config push --remote`.
3. `npm install`, then `npm start`, and open <http://localhost:4310>.

`npm test` runs the tests, with an in-memory database: they never touch the Supabase project. `npm run typecheck` checks the types.

## Put it online

**On Vercel:** `vercel.json` has the settings. The app runs as one function in Mumbai, and Vercel starts the readings.

1. Set the variables from `.env.example` in the Vercel project, with `BASE_URL` as the public address and a random `CRON_SECRET`.
2. `npx vercel deploy --prod`.

On Vercel's free plan a reading starts at any time within its hour: 07:30 to 08:30 and 19:30 to 20:30 IST. Two more, an hour apart, read what was left or failed. Each court is read in a run of its own. The free plan is for personal, non-commercial use.

**Anywhere else:** build the `Dockerfile` on a host that keeps a container running, with HTTPS in front. It reads at 07:00 and 19:30 IST by itself. `/healthz` answers `ok` while it is up.

**Either way:**

1. In `supabase/config.jsonc`, change `site_url` and `additional_redirect_urls` to the public address. Then `npx supabase config push --remote`.
2. Set up a mail service. Give its details to Peshi (`SMTP_URL`, `MAIL_FROM`) for alerts, and to Supabase (Authentication, Emails, SMTP) for sign-up and password emails. Supabase's built-in sender only reaches the project's own team, a few emails an hour. Then uncomment `template` in `supabase/config.jsonc` and push it again.

The free Supabase plan pauses unused projects, has no backups, and holds 500 MB: every court's lists can come close to that on a busy week. Use a paid plan for real users.

## Where things are

- `supabase/migrations/`: the tables, and the rules that keep each person's rows to themselves.
- `src/courts/`: `courts.ts` has every court, its case types and seats. `sources.ts`, `open-courts.ts` and `portal-lists.ts` say where the lists are. `tables.ts` has each court's layout for the shared reader in `table-parser.ts`; `parsers.ts` and `web-lists.ts` read the rest. `ecourts.ts` is the order search.
- Several High Courts publish only on the shared eCourts portal, which shuts out visitors who ask for much at once. `portal-lists.ts` waits between requests, and those courts are read one after another. Keep it that way.
- `src/cause-lists.ts`: the schedule. `src/alerts.ts`: the emails. `src/app.ts`: the pages and API.
