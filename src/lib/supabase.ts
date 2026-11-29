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
  const client = getSupabaseAdmin();
  const payload: Record<string, unknown> = { ...record };
  const optionalColumns = ["total_pg", "total_essay"];

  for (let attempt = 0; attempt <= optionalColumns.length; attempt += 1) {
    const { data, error } = await client
      .from("conversion_histories")
      .insert(payload)
      .select("*")
      .single();
    if (!error) return data as ConversionHistory;

    const missingColumn = optionalColumns.find((column) =>
      isMissingSchemaColumn(error, column),
    );
    if (!missingColumn || attempt === optionalColumns.length) {
      throw new Error(`Failed to save conversion history: ${error.message}`);
    }
    delete payload[missingColumn];
  }
  throw new Error("Failed to save conversion history after schema compatibility retries.");
}

function isMissingSchemaColumn(
  error: { code?: string; message?: string; details?: string },
  column: string,
): boolean {
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  return (
    text.toLowerCase().includes(column.toLowerCase()) &&
    (error.code === "PGRST204" ||
      error.code === "42703" ||
      /schema cache|column.+(?:not found|does not exist)|could not find/i.test(text))
  );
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
