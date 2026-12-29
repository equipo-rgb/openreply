import { NextRequest, NextResponse } from "next/server";
import { getBaseUrl } from "@/lib/env";
import { openLink } from "@/lib/flows/links";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const url = await openLink((await params).id, request.headers.get("user-agent"));
  const response = NextResponse.redirect(url ?? new URL("/", getBaseUrl()), { status: 302 });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
