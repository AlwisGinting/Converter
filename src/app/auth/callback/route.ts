import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncAccountAccess } from "@/lib/auth-admin";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const code = request.nextUrl.searchParams.get("code");
  if (!code) {
    return NextResponse.redirect(new URL("/login?error=auth_failed", request.url));
  }

  const supabase = await createClient();
  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) {
    return NextResponse.redirect(new URL("/login?error=auth_failed", request.url));
  }

  const { data, error: userError } = await supabase.auth.getUser();
  if (userError || !data.user?.email) {
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL("/login?error=auth_failed", request.url));
  }

  try {
    const access = await syncAccountAccess(data.user);
    if (access.status !== "approved") {
      return NextResponse.redirect(new URL("/pending", request.url));
    }
  } catch (error) {
    console.error("Failed to initialize account access.", error);
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL("/login?error=account_setup_failed", request.url));
  }

  return NextResponse.redirect(new URL("/", request.url));
}
