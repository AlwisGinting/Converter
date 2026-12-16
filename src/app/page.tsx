import Dashboard from "@/app/dashboard";
import { syncAccountAccess } from "@/lib/auth-admin";
import { createClient } from "@/lib/supabase/server";

export default async function Home() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error) throw new Error(`Gagal memuat sesi pengguna: ${error.message}`);
  const access = data.user ? await syncAccountAccess(data.user) : null;

  return (
    <Dashboard
      initialHistories={[]}
      initialUserEmail={data.user?.email ?? ""}
      isAdmin={access?.role === "admin"}
      role={access?.role ?? "user"}
    />
  );
}
