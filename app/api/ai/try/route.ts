import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectionOf } from "@/lib/ai/claude";
import { decideNext } from "@/lib/ai/decide";
import { readerKeyOf } from "@/lib/ai/openrouter";
import { defaults, introduce, overBudget, recordReading, recordSpend, spentToday, whatIsMissing, type ModelId } from "@/lib/ai/settings";
import { NoAnswer } from "@/lib/ai/think";
import { prisma } from "@/lib/db/client";
import { aiStepSchema } from "@/lib/flows/definition";
import { firstProblem } from "@/lib/flows/store";
import { knownTags } from "@/lib/flows/tags";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

const bodySchema = z.object({
  account: z.string().min(1, "Elige una cuenta"),
  step: aiStepSchema,
  lines: z.array(z.object({ from: z.enum(["person", "account"]), text: z.string().max(2000) })).max(60),
  /** Its first answer, the one that says it is an AI. */
  first: z.boolean(),
});

/** What the AI would say, for trying a conversation out. Nothing is sent. */
export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede probar la IA.", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const { step, lines, first } = parsed.data;
  const account = await prisma.instagramAccount.findFirst({
    where: { id: parsed.data.account, workspaceId: context.workspaceId },
    select: { id: true, username: true, aiSettings: true },
  });
  if (!account) return fail("Esa cuenta de Instagram no está en este espacio", 404);
  const settings = account.aiSettings;
  const missing = whatIsMissing(settings);
  const connection = connectionOf(settings);
  if (missing || !settings || !connection) return fail(missing ?? "Falta configurar la IA.", 409);
  if (overBudget(settings, await spentToday(account.id)))
    return fail("Hoy ya se ha llegado al gasto máximo. Súbelo en la página IA o prueba mañana.", 409);
  try {
    const { decision } = await decideNext({
      readerKey: readerKeyOf(settings),
      claudeCanAfford: true,
      onRead: (cost, settled) => recordReading(account.id, cost, settled),
      connection,
      username: account.username,
      knowledge: { ...settings, model: settings.model as ModelId },
      step,
      tags: await knownTags(account.id),
      lines,
      person: null,
      onCost: (cost) => recordSpend(account.id, cost),
    });
    if (first && decision.message)
      decision.message = introduce(settings.intro || defaults(account.username).intro, decision.message);
    return NextResponse.json({ success: true, data: decision });
  } catch (error) {
    if (error instanceof NoAnswer) return fail(`${error.message}.`, 502);
    throw error;
  }
}
