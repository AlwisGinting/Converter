import { NextResponse } from "next/server";
import { listConversionHistories } from "@/lib/supabase";

export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json({ histories: await listConversionHistories() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load conversion history.";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
