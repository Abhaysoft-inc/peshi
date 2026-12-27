/** The whole app as one Vercel Function. vercel.json sends every request here. */

import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { adminClient } from '../src/supabase.ts';

const config = loadConfig();

export default createApp(config, adminClient(config));
