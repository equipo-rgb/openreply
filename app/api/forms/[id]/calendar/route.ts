/** Where Cal.com tells us that someone has booked, moved or cancelled a call. */
import { NextRequest, NextResponse } from "next/server";
import { takeNotice } from "@/lib/forms/calendar";
import { readText } from "@/lib/integrations/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const body = await readText(request, 256 * 1024).catch(() => null);
  if (body === null) return NextResponse.json({ success: false }, { status: 400 });
  const taken = await takeNotice((await params).id, body, request.headers.get("x-cal-signature-256"));
  return NextResponse.json({ success: taken }, { status: taken ? 200 : 401 });
}
