import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkConnection, connectionOf, ensureIdentity, identityOf, readIds } from "@/lib/ai/claude";
import { readerKeyOf } from "@/lib/ai/openrouter";
import { defaults, saveSettingsSchema, usedToday, whatIsMissing } from "@/lib/ai/settings";
import { prisma } from "@/lib/db/client";
import { firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

async function describeAccount(account: { id: string; username: string }) {
  const [saved, used] = await Promise.all([
    prisma.aiSettings.findUnique({ where: { instagramAccountId: account.id } }),
    usedToday(account.id),
  ]);
  const start = defaults(account.username);
  const settings = saved
    ? Object.fromEntries(Object.keys(start).map((name) => [name, saved[name as keyof typeof start]]))
    : start;
  return {
    account: { id: account.id, username: account.username },
    settings,
    connected: connectionOf(saved) !== null,
    identity: identityOf(account.id),
    spentCents: (used?.costMicros ?? 0) / 10_000,
    reader: {
      connected: readerKeyOf(saved) !== null,
      reads: used?.reads ?? 0,
      settled: used?.settled ?? 0,
      spentCents: (used?.readMicros ?? 0) / 10_000,
    },
    missing: whatIsMissing(saved),
  };
}

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  // Claude has to find our signature from the moment the steps are on screen.
  await ensureIdentity();
  const accounts = await prisma.instagramAccount.findMany({
    where: { workspaceId: context.workspaceId },
    orderBy: { connectedAt: "desc" },
    select: { id: true, username: true },
  });
  return NextResponse.json({ success: true, data: await Promise.all(accounts.map(describeAccount)) });
}

const bodySchema = z.object({
  account: z.string().min(1),
  /** Only what was changed: the rest may have moved on since the page was opened. */
  settings: z.record(z.string(), z.unknown()).optional(),
  /** What the Claude Console shows at the end, pasted as it comes. */
  connect: z.string().max(5000).optional(),
});

export async function PUT(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede cambiar la IA.", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const { settings: changes, connect } = parsed.data;
  const account = await prisma.instagramAccount.findFirst({
    where: { id: parsed.data.account, workspaceId: context.workspaceId },
    select: { id: true, username: true },
  });
  if (!account) return fail("Esa cuenta de Instagram no está en este espacio", 404);

  const saved = await prisma.aiSettings.findUnique({ where: { instagramAccountId: account.id } });
  const start = defaults(account.username);
  const names = (Object.keys(start) as Array<keyof typeof start>).filter((name) => changes && name in changes);
  const whole = saveSettingsSchema.safeParse({ ...start, ...saved, ...changes });
  if (names.length > 0 && !whole.success) return fail(firstProblem(whole.error), 400);
  const settings = whole.success ? Object.fromEntries(names.map((name) => [name, whole.data[name]])) : {};
  const model = (names.includes("model") && whole.data?.model) || saved?.model || start.model;
  const ids = connect === undefined ? null : readIds(connect);
  if (connect !== undefined && !ids)
    return fail("Ahí falta algo. Tienen que estar el código que empieza por fdrl_ y el de tu organización, que es largo y con guiones.", 400);
  if (ids) {
    const problem = await checkConnection({ accountId: account.id, ...ids }, model);
    if (problem) return fail(problem, 400);
  }
  const data = {
    ...settings,
    ...(ids && { claudeRuleId: ids.ruleId, claudeOrganizationId: ids.organizationId, claudeWorkspaceId: ids.workspaceId }),
  };
  await prisma.aiSettings.upsert({
    where: { instagramAccountId: account.id },
    create: { ...start, ...data, instagramAccountId: account.id },
    update: data,
  });
  return NextResponse.json({ success: true, data: await describeAccount(account) });
}
