import { createApp } from './app.ts';
import { startSchedule } from './cause-lists.ts';
import { loadConfig } from './config.ts';
import { createMailer } from './mail.ts';
import { adminClient } from './supabase.ts';

const config = loadConfig();
const admin = adminClient(config);

createApp(config, admin).listen(config.port, config.host, (err?: Error) => {
  if (err) {
    console.error(`Could not start on port ${config.port}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Peshi is running at ${config.baseUrl}`);
  if (!config.smtpUrl) console.log('SMTP_URL is not set, so no alerts are emailed.');
  startSchedule(admin, createMailer(config), config.baseUrl);
});
