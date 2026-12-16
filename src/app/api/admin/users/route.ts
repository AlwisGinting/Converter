import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { getAccountAccess, isAdminEmail } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase";

type AdminCheck =
  | { authorized: true; user: User }
  | { authorized: false; response: NextResponse };

async function getCurrentAdmin(): Promise<AdminCheck> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.email || !isAdminEmail(data.user.email)) {
    return {
      authorized: false,
      response: NextResponse.json({ error: "Akses admin diperlukan." }, { status: 403 }),
    };
  }
  return { authorized: true, user: data.user };
}

export async function GET(): Promise<NextResponse> {
  const admin = await getCurrentAdmin();
  if (!admin.authorized) return admin.response;

  try {
    const client = getSupabaseAdmin();
    const pendingUsers: { id: string; email: string; created_at: string; role: string; status: string }[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const { data, error } = await client.auth.admin.listUsers({
        page,
        perPage: 1000,
      });
      if (error) throw new Error(error.message);

      for (const user of data.users) {
        const access = getAccountAccess(user.email, user.app_metadata);
        if (user.email && !isAdminEmail(user.email)) {
          pendingUsers.push({
            id: user.id,
            email: user.email,
            created_at: user.created_at,
            role: access.role,
            status: access.status,
          });
        }
      }

      if (data.users.length < 1000) break;
    }

    return NextResponse.json({ users: pendingUsers });
  } catch (error) {
    console.error("Failed to load pending users.", error);
    return NextResponse.json(
      { error: "Inbox persetujuan tidak dapat dimuat." },
      { status: 503 },
    );
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const admin = await getCurrentAdmin();
  if (!admin.authorized) return admin.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body JSON tidak valid." }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 400 });
  }
  const { userId, action, role } = body as { userId?: unknown; action?: unknown; role?: unknown };
  if (
    typeof userId !== "string" ||
    (action !== "approve" && action !== "reject" && action !== "setRole") ||
    (role !== undefined && role !== "guru" && role !== "staf")
  ) {
    return NextResponse.json(
      { error: "userId dan action approve/reject wajib diisi." },
      { status: 400 },
    );
  }

  try {
    const client = getSupabaseAdmin();
    const { data, error } = await client.auth.admin.getUserById(userId);
    if (error) throw new Error(error.message);
    const target = data.user;
    if (!target?.email) {
      return NextResponse.json({ error: "Akun tidak ditemukan." }, { status: 404 });
    }
    if (isAdminEmail(target.email)) {
      return NextResponse.json(
        { error: "Status akun admin tidak dapat diubah dari inbox." },
        { status: 409 },
      );
    }
    const access = getAccountAccess(target.email, target.app_metadata);
    if (action !== "setRole" && access.status !== "pending") {
      return NextResponse.json(
        { error: "Akun ini sudah tidak menunggu persetujuan." },
        { status: 409 },
      );
    }
    const nextRole = role === "staf" ? "staf" : role === "guru" ? "guru"
      : access.role === "staf" ? "staf" : "guru";
    const status = action === "approve" ? "approved"
      : action === "reject" ? "rejected" : access.status;
    const { error: updateError } = await client.auth.admin.updateUserById(userId, {
      app_metadata: { ...target.app_metadata, role: nextRole, status },
    });
    if (updateError) throw new Error(updateError.message);

    return NextResponse.json({ userId, status, role: nextRole });
  } catch (error) {
    console.error("Failed to update pending user.", error);
    return NextResponse.json(
      { error: "Status persetujuan akun tidak dapat diperbarui." },
      { status: 503 },
    );
  }
}
