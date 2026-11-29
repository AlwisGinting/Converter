import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ConversionHistory } from "@/lib/types";

let adminClient: SupabaseClient | undefined;

export function getSupabaseAdmin(): SupabaseClient {
  if (adminClient) return adminClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  adminClient = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return adminClient;
}

export async function insertConversionHistory(
  record: Omit<ConversionHistory, "id" | "created_at">,
): Promise<ConversionHistory> {
  const { data, error } = await getSupabaseAdmin()
    .from("conversion_histories")
    .insert(record)
    .select("*")
    .single();

  if (error) throw new Error(`Failed to save conversion history: ${error.message}`);
  return data as ConversionHistory;
}

export async function listConversionHistories(): Promise<ConversionHistory[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("conversion_histories")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(30);

  if (error) throw new Error(`Failed to load conversion history: ${error.message}`);
  return (data ?? []) as ConversionHistory[];
}
