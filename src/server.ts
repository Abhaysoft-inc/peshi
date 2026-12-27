import path from 'node:path';
import { createApp } from './app.ts';
import { startSchedule } from './cause-lists.ts';
import { openDb } from './db.ts';
import { Orders } from './orders.ts';

const port = Number(process.env.PORT) || 4310;
const dataDir = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data');

const db = openDb(path.join(dataDir, 'tracker.db'));
const app = createApp(db, new Orders(db, path.join(dataDir, 'orders')));

// This computer only: there is no sign-in.
app.listen(port, '127.0.0.1', (err?: Error) => {
  if (err) {
    console.error(`Could not start on port ${port}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Peshi is running at http://localhost:${port}`);
  startSchedule(db);
});
