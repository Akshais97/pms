import { NextResponse } from "next/server";
import { googleEnabled } from "@/lib/server/oauth";
export async function GET() {
  return NextResponse.json({ google: await googleEnabled() }, { headers: { "cache-control": "no-store" } });
}
