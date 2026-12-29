import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CALLBACK_PATH, COOKIE, COOKIE_SECONDS, startConnection } from "@/lib/ai/openrouter";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });
const bodySchema = z.object({ account: z.string().min(1) });

async function accountFrom(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede cambiar la IA.", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Elige una cuenta", 400);
  const account = await prisma.instagramAccount.findFirst({
    where: { id: parsed.data.account, workspaceId: context.workspaceId },
    select: { id: true, username: true, workspaceId: true },
  });
  return account ?? fail("Esa cuenta de Instagram no está en este espacio", 404);
}

/** Where the owner has to go to allow it. */
export async function POST(request: NextRequest) {
  const account = await accountFrom(request);
  if (account instanceof NextResponse) return account;
  const { url, cookie } = startConnection(account.id, account.workspaceId, account.username);
  const response = NextResponse.json({ success: true, data: { url } });
  response.cookies.set(COOKIE, cookie, {
    httpOnly: true,
    sameSite: "lax",
    secure: getBaseUrl().startsWith("https://"),
    path: CALLBACK_PATH,
    maxAge: COOKIE_SECONDS,
  });
  return response;
}

/** Forgets the key here. In OpenRouter it is the owner who deletes it. */
export async function DELETE(request: NextRequest) {
  const account = await accountFrom(request);
  if (account instanceof NextResponse) return account;
  await prisma.aiSettings.updateMany({ where: { instagramAccountId: account.id }, data: { openrouterKey: null } });
  return NextResponse.json({ success: true });
}
