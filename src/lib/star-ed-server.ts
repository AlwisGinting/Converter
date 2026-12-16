import { createClient } from "@/lib/supabase/server";
export async function currentEmail(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.email?.toLowerCase() ?? null;
}
export const str = (e: Record<string, unknown>, k: string, max = 500) =>
  typeof e[k] === "string" ? (e[k] as string).trim().slice(0, max) : "";
export const num = (e: Record<string, unknown>, k: string) => {
  const v = typeof e[k] === "number" ? e[k] : Number(e[k]);
  return Number.isFinite(v) ? v : 0;
};
export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try { return (await request.json()) as Record<string, unknown>; } catch { return null; }
}
