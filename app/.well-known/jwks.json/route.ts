import { NextResponse } from "next/server";
import { publicKeys } from "@/lib/ai/claude";

export const dynamic = "force-dynamic";

/** The public half of the key OpenReply signs with. */
export async function GET() {
  return NextResponse.json({ keys: await publicKeys() });
}
