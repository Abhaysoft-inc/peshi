# Peshi

Peshi (पेशी, a court hearing) shows an advocate which of their matters are on the court lists, and fetches orders. It runs on your own computer, for one person, with no sign-in.

## Start it

Needs Node.js 24 or newer.

```powershell
npm install
npm start
```

Then open <http://localhost:4310>.

## What it does

- **Cause lists:** reads each court's published lists at 07:00 and 19:30 IST and shows the matters that match your case numbers or your name. It only reads while it is running, and catches up on a missed reading when you start it. "Check courts now" reads them at once.
- **Orders:** shows the captcha of the High Courts portal (hcservices.ecourts.gov.in), you type it, and you can open or save the orders it finds. It needs the case's CNR.

It does not solve captchas and does not show live display boards.

| Court | Cause lists | Orders |
|---|---|---|
| Delhi High Court | Yes | Yes |
| Supreme Court | Yes | No |
| Other High Courts | No | Yes |
| District courts, tribunals | No | No |

Always confirm a listing in the court's PDF, which every item links to. A list marked "No items read" is one the app could not read: open it and check. A name match can be someone else with the same name.

## Where things are

- `data/`: your cases (`tracker.db`) and saved orders (`orders/`). Back this folder up. Lists older than 7 days are deleted; cases and orders are not.
- `src/courts/sources.ts` and `src/courts/parsers.ts`: where each court's lists are and how they are read. A new court needs an entry in both, and in `courts.ts`.
- `src/courts/ecourts.ts`: the order search.

`npm test` runs the tests, `npm run typecheck` checks the types. `PORT` and `DATA_DIR` can be set as environment variables.
