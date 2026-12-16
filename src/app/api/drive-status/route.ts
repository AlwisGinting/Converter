import { NextResponse } from "next/server";
import { DRIVE_TARGET_EMAIL, getDriveAccountEmail, getDriveAuthMode } from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const mode = getDriveAuthMode();
  const email = mode === "not_configured" ? null : await getDriveAccountEmail();
  return NextResponse.json({
    mode,
    email,
    targetEmail: DRIVE_TARGET_EMAIL,
    targetConnected: email === DRIVE_TARGET_EMAIL,
  });
}
