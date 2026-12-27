/** Settings, from the environment or a .env file. See .env.example. */

export interface Config {
  port: number;
  host: string;
  /** Where people reach Peshi, without a trailing slash. */
  baseUrl: string;
  supabaseUrl: string;
  /** The publishable (anon) key: acts as whoever is signed in. */
  supabaseKey: string;
  /** The secret (service role) key: skips the access rules. Server only. */
  supabaseSecretKey: string;
  smtpUrl: string | null;
  mailFrom: string;
  /** When set, only people who have this code can sign up. */
  signupCode: string | null;
  /** Vercel sends this when it starts the scheduled reading. */
  cronSecret: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
    return value;
  };
  const port = Number(env.PORT) || 4310;
  const baseUrl = new URL(env.BASE_URL?.trim() || `http://localhost:${port}`).origin;
  const smtpUrl = env.SMTP_URL?.trim() || null;
  return {
    port,
    host: env.HOST?.trim() || '127.0.0.1',
    baseUrl,
    supabaseUrl: need('SUPABASE_URL'),
    supabaseKey: need('SUPABASE_PUBLISHABLE_KEY'),
    supabaseSecretKey: need('SUPABASE_SECRET_KEY'),
    smtpUrl,
    mailFrom: smtpUrl ? need('MAIL_FROM') : '',
    signupCode: env.SIGNUP_CODE?.trim() || null,
    cronSecret: env.CRON_SECRET?.trim() || null,
  };
}
