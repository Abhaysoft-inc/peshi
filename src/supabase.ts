import { createServerClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Request, Response } from 'express';
import type { Config } from './config.ts';
import type { Database } from './database.types.ts';

export type Db = SupabaseClient<Database>;

/** The server's own access: the courts' lists, alerts and the calendar. It skips row level security. */
export const adminClient = (config: Config): Db =>
  createClient<Database>(config.supabaseUrl, config.supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

/** A client with no one signed in, that keeps nothing. */
export const anonymousClient = (config: Config): Db =>
  createClient<Database>(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

/**
 * Acts as the person making the request, so the database only shows them their
 * own rows. The session lives in cookies that page scripts cannot read.
 */
export function userClient(config: Config, req: Request, res: Response): Db {
  return createServerClient<Database>(config.supabaseUrl, config.supabaseKey, {
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: config.baseUrl.startsWith('https:'), path: '/' },
    cookies: {
      getAll: () => parseCookieHeader(req.headers.cookie ?? '').map(({ name, value }) => ({ name, value: value ?? '' })),
      setAll: (cookies) => {
        if (res.headersSent) return;
        for (const { name, value, options } of cookies) res.append('set-cookie', serializeCookieHeader(name, value, options));
      },
    },
  }) as unknown as Db;
}

/** The data of a Supabase answer, or its error thrown. */
export function must<T>(answer: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (answer.error) throw new Error(`Supabase: ${answer.error.message}`, { cause: answer.error });
  return answer.data as NonNullable<T>;
}

/** For answers that carry no data. */
export function ok(answer: { error: { message: string } | null }): void {
  if (answer.error) throw new Error(`Supabase: ${answer.error.message}`, { cause: answer.error });
}
