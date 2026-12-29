/** Where Cal.com tells us that someone has booked, moved or cancelled a call. */
import { NextRequest, NextResponse } from "next/server";
import { takeNotice } from "@/lib/forms/calendar";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const body = await request.text();
  if (body.length > 500_000) return NextResponse.json({ success: false }, { status: 413 });
  const taken = await takeNotice((await params).id, body, request.headers.get("x-cal-signature-256"));
  return NextResponse.json({ success: taken }, { status: taken ? 200 : 401 });
}
