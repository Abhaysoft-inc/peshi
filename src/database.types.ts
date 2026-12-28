/** The database's shape. Keep it in step with supabase/migrations. */

import type { FoundOrder } from './courts/ecourts.ts';

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Table<Row, Insert, Update = Partial<Insert>> = { Row: Row; Insert: Insert; Update: Update; Relationships: [] };

type Listing = {
  id: number; user_id: string; matter_id: number | null; names: string[]; court: string; list_date: string; list_title: string;
  url: string; item_no: string; court_room: string; judges: string; stage: string; case_text: string; parties: string;
  remarks: string; notified_at: string | null; first_seen_at: string;
};
type Matter = {
  id: number; user_id: string; court: string; case_number: string; case_key: string; cnr: string | null; title: string;
  notes: string; next_date: string | null; archived_at: string | null; created_at: string;
};
type Profile = { id: string; name: string; email_alerts: boolean; calendar_token: string; created_at: string };
type Order = {
  id: number; matter_id: number; user_id: string; order_date: string | null; order_no: string; judge: string; path: string;
  hash: string; saved_at: string;
};
type CauseList = {
  id: number; court: string; list_date: string; title: string; url: string; hash: string; entry_count: number; fetched_at: string;
};
type Reading = { court: string; slot: string; checked_at: string | null; error: string | null; started_at: string | null };
type OrderSearch = {
  user_id: string; id: string; matter_id: number | null; cnr: string; cookies: Record<string, string>; orders: FoundOrder[]; expires_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<Profile, Partial<Profile> & { id: string }>;
      matters: Table<Matter, Partial<Matter> & Pick<Matter, 'court' | 'case_number' | 'case_key'>>;
      advocate_names: Table<
        { user_id: string; name_key: string; name: string },
        { user_id?: string; name_key: string; name: string }
      >;
      orders: Table<Order, Partial<Order> & Pick<Order, 'matter_id' | 'path' | 'hash'>>;
      listings: Table<Listing, Partial<Listing>>;
      cause_lists: Table<CauseList, Partial<CauseList>>;
      readings: Table<Reading, Partial<Reading> & Pick<Reading, 'court'>>;
      order_searches: Table<OrderSearch, Partial<OrderSearch> & Omit<OrderSearch, 'id' | 'orders' | 'matter_id'>>;
    };
    Views: Record<never, never>;
    Functions: {
      my_hearings: {
        Args: { p_from: string };
        Returns: Omit<Listing, 'user_id' | 'notified_at' | 'first_seen_at'>[];
      };
      save_my_listings: { Args: { p_from: string }; Returns: undefined };
      save_listings: { Args: { p_user?: string; p_from: string; p_notified: boolean }; Returns: undefined };
      store_cause_list: {
        Args: { p_court: string; p_date: string; p_title: string; p_url: string; p_hash: string; p_entries: Json };
        Returns: undefined;
      };
      claim_reading: { Args: { p_court: string }; Returns: boolean };
      count_try: { Args: { p_key: string; p_max: number; p_seconds: number }; Returns: boolean };
      clean_up: { Args: { p_before: string }; Returns: undefined };
      pending_alerts: {
        Args: { p_from: string };
        Returns: { user_id: string; email: string; name: string; listings: Json }[];
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
