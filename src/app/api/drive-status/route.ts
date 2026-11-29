import { NextResponse } from "next/server";
import { getDriveAuthMode } from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return NextResponse.json({ mode: getDriveAuthMode() });
}
