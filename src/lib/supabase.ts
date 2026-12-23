/// <reference types="vite/client" />
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('Supabase URL or Anon Key is missing from environment variables (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY). Note: Local SQLite database and disk storage are fully operational as primary backend.');
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key'
);

/**
 * Diagnostic function to test the Supabase connection, table schemas, RLS policies, and Storage bucket status.
 */
export async function diagnoseSupabaseConnection(): Promise<{
  success: boolean;
  connected: boolean;
  message: string;
  urlConfigured: boolean;
  keyConfigured: boolean;
  storageBucketAccessible: boolean;
  errors: Array<{ table?: string; error: string; code?: string; details?: string }>;
}> {
  const urlConfigured = Boolean(supabaseUrl);
  const keyConfigured = Boolean(supabaseAnonKey);
  const errors: Array<{ table?: string; error: string; code?: string; details?: string }> = [];

  if (!urlConfigured || !keyConfigured) {
    const msg = 'Supabase VITE_SUPABASE_URL and/or VITE_SUPABASE_ANON_KEY are missing from environment variables.';
    console.info(`[Supabase Diagnostics] ${msg}`);
    return {
      success: false,
      connected: false,
      message: msg,
      urlConfigured,
      keyConfigured,
      storageBucketAccessible: false,
      errors: [],
    };
  }

  const tablesToTest = ['registrations', 'dancers', 'singers', 'general_performers'];
  let connected = false;

  for (const table of tablesToTest) {
    try {
      const { data, error } = await supabase.from(table).select('*').limit(1);
      if (error) {
        console.warn(`[Supabase Diagnostics] Notice for table "${table}":`, error.message);
        errors.push({
          table,
          error: error.message,
          code: error.code,
          details: error.details,
        });
      } else {
        connected = true;
        console.info(`[Supabase Diagnostics] Successfully queried table "${table}". Rows:`, data?.length ?? 0);
      }
    } catch (err: any) {
      console.warn(`[Supabase Diagnostics] Exception querying table "${table}":`, err?.message || err);
    }
  }

  let storageBucketAccessible = false;
  try {
    const { data: buckets, error: bucketErr } = await supabase.storage.listBuckets();
    if (!bucketErr && Array.isArray(buckets)) {
      storageBucketAccessible = true;
      console.info('[Supabase Diagnostics] Storage buckets available:', buckets.map(b => b.name));
    } else if (bucketErr) {
      console.warn('[Supabase Diagnostics] Storage buckets list notice:', bucketErr.message);
    }
  } catch (err) {
    console.warn('[Supabase Diagnostics] Storage accessibility check notice:', err);
  }

  const success = connected;
  const message = success
    ? 'Supabase PostgreSQL connection established and verified.'
    : 'Supabase PostgreSQL connection notice.';

  return {
    success,
    connected,
    message,
    urlConfigured,
    keyConfigured,
    storageBucketAccessible,
    errors,
  };
}

export * from './api';
