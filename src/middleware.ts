import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getAccountAccess } from "@/lib/auth";

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  if (
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname === "/auth/callback" ||
    pathname.startsWith("/auth/callback/") ||
    pathname.startsWith("/jadwal/") ||
    pathname.startsWith("/jadwal-kelas/") ||
    pathname.startsWith("/materi/") ||
    pathname.startsWith("/daftar/") ||
    pathname === "/api/daftar"
  ) {
    return NextResponse.next();
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "Supabase middleware is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    );
  }

  let supabaseResponse = NextResponse.next({ request });
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        supabaseResponse = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, options);
        }
      },
    },
  });

  // Guard against a slow/unreachable Supabase auth endpoint hanging the
  // middleware until Vercel kills it with MIDDLEWARE_INVOCATION_TIMEOUT.
  // On timeout/error the user is treated as unauthenticated: public/login
  // routes already returned above, protected pages go to /login and API
  // routes get 401, so there is no redirect loop.
  const AUTH_TIMEOUT_MS = 3000;
  const authResult = await Promise.race([
    supabase.auth.getUser().catch(() => null),
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), AUTH_TIMEOUT_MS),
    ),
  ]);
  const user =
    authResult && !authResult.error ? authResult.data.user : null;
  if (!user?.email) {
    const response =
      pathname === "/api" || pathname.startsWith("/api/")
        ? NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        : NextResponse.redirect(new URL("/login", request.url));
    for (const cookie of supabaseResponse.cookies.getAll()) {
      response.cookies.set(cookie);
    }
    return response;
  }

  const access = getAccountAccess(user.email, user.app_metadata);
  const canCheckAccount =
    pathname === "/pending" || pathname === "/api/auth/status";
  if (
    access.role === "admin" ||
    access.status === "approved" ||
    canCheckAccount
  ) {
    if (pathname === "/pending" && access.status === "approved") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return supabaseResponse;
  }

  const response =
    pathname === "/api" || pathname.startsWith("/api/")
      ? NextResponse.json(
          { error: "Account access is not approved.", status: access.status },
          { status: 403 },
        )
      : NextResponse.redirect(new URL("/pending", request.url));

  for (const cookie of supabaseResponse.cookies.getAll()) {
    response.cookies.set(cookie);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico$).*)"],
};
