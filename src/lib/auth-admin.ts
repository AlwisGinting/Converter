import type { User } from "@supabase/supabase-js";
import { getAccountAccess } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function syncAccountAccess(user: User) {
  const access = getAccountAccess(user.email, user.app_metadata);
  if (
    user.app_metadata.role === access.role &&
    user.app_metadata.status === access.status
  ) {
    return access;
  }

  const { error } = await getSupabaseAdmin().auth.admin.updateUserById(user.id, {
    app_metadata: { ...user.app_metadata, ...access },
  });
  if (error) {
    throw new Error(`Gagal menyinkronkan akses akun: ${error.message}`);
  }

  return access;
}
