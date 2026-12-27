# Peshi

Peshi (पेशी, a court hearing) tells advocates when they are on a court's list, and keeps their orders.

- **Listings:** reads each court's cause lists every morning and evening and matches them to people's case numbers and names. One email per new listing, and again if the item or court changes.
- **Orders:** shows the captcha of the High Courts portal (hcservices.ecourts.gov.in), the person types it, and Peshi lists the orders to open or save. It needs the case's CNR.
- **Cases:** notes, a next date, saved orders and every past listing. An archive for finished ones.
- **Calendar:** a private link to subscribe to from any calendar app.

It does not solve captchas and does not show live display boards.

| Court | Cause lists | Orders |
|---|---|---|
| Delhi High Court | Yes | Yes |
| Supreme Court | Yes | No |
| Other High Courts | No | Yes |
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

On Vercel's free plan a reading starts at any time within its hour: 07:30 to 08:30 and 19:30 to 20:30 IST. A second one an hour later retries what failed. The free plan is for personal, non-commercial use.

**Anywhere else:** build the `Dockerfile` on a host that keeps a container running, with HTTPS in front. It reads at 07:00 and 19:30 IST by itself. `/healthz` answers `ok` while it is up.

**Either way:**

1. In `supabase/config.jsonc`, change `site_url` and `additional_redirect_urls` to the public address. Then `npx supabase config push --remote`.
2. Set up a mail service. Give its details to Peshi (`SMTP_URL`, `MAIL_FROM`) for alerts, and to Supabase (Authentication, Emails, SMTP) for sign-up and password emails. Supabase's built-in sender only reaches the project's own team, a few emails an hour. Then uncomment `template` in `supabase/config.jsonc` and push it again.

The free Supabase plan pauses unused projects and has no backups. Use a paid plan for real users.

## Where things are

- `supabase/migrations/`: the tables, and the rules that keep each person's rows to themselves.
- `src/courts/`: where each court's lists are (`sources.ts`), how they are read (`parsers.ts`), and the order search (`ecourts.ts`). A new court needs an entry in the first two, and in `courts.ts`.
- `src/cause-lists.ts`: the schedule. `src/alerts.ts`: the emails. `src/app.ts`: the pages and API.
