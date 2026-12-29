import { NextRequest, NextResponse } from "next/server";
import { CALLBACK_PATH, COOKIE, finishConnection, readTrip } from "@/lib/ai/openrouter";
import { defaults } from "@/lib/ai/settings";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

function back(result: "ok" | "no" | "forbidden") {
  const response = NextResponse.redirect(`${getBaseUrl()}/ai?lector=${result}`);
  // Good for one return only.
  response.cookies.set(COOKIE, "", { path: CALLBACK_PATH, maxAge: 0 });
  return response;
}

/** The owner returns from OpenRouter, having allowed it or not. */
export async function GET(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return NextResponse.redirect(`${getBaseUrl()}/login`);
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const trip = readTrip(request.cookies.get(COOKIE)?.value, searchParams.get("state"));
  if (!code || !trip) return back("no");
  if (trip.workspaceId !== context.workspaceId || !canManageWorkspace(context.role)) return back("forbidden");
  const account = await prisma.instagramAccount.findFirst({
    where: { id: trip.accountId, workspaceId: context.workspaceId },
    select: { id: true, username: true },
  });
  if (!account) return back("forbidden");
  const openrouterKey = await finishConnection(code, trip.verifier);
  if (!openrouterKey) return back("no");
  await prisma.aiSettings.upsert({
    where: { instagramAccountId: account.id },
    create: { ...defaults(account.username), openrouterKey, instagramAccountId: account.id },
    update: { openrouterKey },
  });
  return back("ok");
}
