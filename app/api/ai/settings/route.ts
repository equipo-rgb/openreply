import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { defaults, readKey, saveSettingsSchema, spentToday, whatIsMissing } from "@/lib/ai/settings";
import { checkKey } from "@/lib/ai/think";
import { prisma } from "@/lib/db/client";
import { firstProblem } from "@/lib/flows/store";
import { encryptToken } from "@/lib/meta/oauth";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

async function describeAccount(account: { id: string; username: string }) {
  const [saved, spent] = await Promise.all([
    prisma.aiSettings.findUnique({ where: { instagramAccountId: account.id } }),
    spentToday(account.id),
  ]);
  const start = defaults(account.username);
  const settings = saved
    ? Object.fromEntries(Object.keys(start).map((name) => [name, saved[name as keyof typeof start]]))
    : start;
  return {
    account: { id: account.id, username: account.username },
    settings,
    // The key itself never leaves the server.
    key: readKey(saved) ? (saved?.apiKeyHint ?? "la del servidor") : null,
    spentCents: spent / 10_000,
    missing: whatIsMissing(saved),
  };
}

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  const accounts = await prisma.instagramAccount.findMany({
    where: { workspaceId: context.workspaceId },
    orderBy: { connectedAt: "desc" },
    select: { id: true, username: true },
  });
  return NextResponse.json({ success: true, data: await Promise.all(accounts.map(describeAccount)) });
}

const bodySchema = z.object({
  account: z.string().min(1),
  settings: saveSettingsSchema.optional(),
  /** Only when it changes. Empty removes it. */
  apiKey: z.string().trim().max(500).optional(),
});

export async function PUT(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede cambiar la IA.", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const { settings, apiKey } = parsed.data;
  const account = await prisma.instagramAccount.findFirst({
    where: { id: parsed.data.account, workspaceId: context.workspaceId },
    select: { id: true, username: true },
  });
  if (!account) return fail("Esa cuenta de Instagram no está en este espacio", 404);

  const saved = await prisma.aiSettings.findUnique({ where: { instagramAccountId: account.id } });
  const model = settings?.model ?? saved?.model ?? defaults(account.username).model;
  if (apiKey) {
    const problem = await checkKey(apiKey, model);
    if (problem) return fail(problem, 400);
  }
  const data = {
    ...settings,
    ...(apiKey === undefined
      ? {}
      : { apiKey: apiKey ? encryptToken(apiKey) : null, apiKeyHint: apiKey ? `termina en ${apiKey.slice(-4)}` : null }),
  };
  await prisma.aiSettings.upsert({
    where: { instagramAccountId: account.id },
    create: { ...defaults(account.username), ...data, instagramAccountId: account.id },
    update: data,
  });
  return NextResponse.json({ success: true, data: await describeAccount(account) });
}
