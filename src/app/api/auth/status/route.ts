import { NextResponse } from "next/server";
import { syncAccountAccess } from "@/lib/auth-admin";
import { createClient } from "@/lib/supabase/server";

export async function GET(): Promise<NextResponse> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.email) {
    return NextResponse.json({ error: "Sesi login tidak valid." }, { status: 401 });
  }

  try {
    const access = await syncAccountAccess(data.user);
    return NextResponse.json({
      email: data.user.email,
      ...access,
    });
  } catch (syncError) {
    console.error("Failed to sync account access status.", syncError);
    return NextResponse.json(
      { error: "Status akun tidak dapat diperiksa. Coba lagi nanti." },
      { status: 503 },
    );
  }
}
