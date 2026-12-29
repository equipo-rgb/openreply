import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { whatIsMissing } from "@/lib/ai/settings";
import { prisma } from "@/lib/db/client";
import { audioIds, audioProblem } from "@/lib/flows/audios";
import { parseSteps } from "@/lib/flows/definition";
import { readResults } from "@/lib/flows/results";
import { readAnswers } from "@/lib/flows/run";
import { findClashes, firstProblem, updateFlowSchema } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const fail = (error: string, status: number) =>
  NextResponse.json({ success: false, error }, { status });
const missing = () => fail("Esta conversación ya no existe", 404);

export async function GET(_request: NextRequest, { params }: Params) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  const flow = await prisma.flow.findFirst({
    where: { id: (await params).id, workspaceId: context.workspaceId },
    include: {
      instagramAccount: { select: { username: true } },
      runs: {
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { id: true, contactId: true, contactName: true, status: true, answers: true, createdAt: true, aiTurns: { where: { status: "REVIEW" }, select: { id: true }, take: 1 } },
      },
    },
  });
  if (!flow) return missing();
  return NextResponse.json({
    success: true,
    data: {
      ...flow,
      // Boxes saved before a field existed get it here: the editor counts on all of them.
      steps: parseSteps(flow.steps) ?? flow.steps,
      runs: flow.runs.map(({ aiTurns, ...run }) => ({ ...run, answers: readAnswers(run.answers), toApprove: aiTurns.length > 0 })),
      results: await readResults(flow.id, parseSteps(flow.steps) ?? []),
    },
    clashes: await findClashes(flow),
  });
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Forbidden", 403);
  const parsed = updateFlowSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const { id } = await params;
  const { steps, ...rest } = "steps" in parsed.data ? parsed.data : { ...parsed.data, steps: null };
  const current = await prisma.flow.findFirst({
    where: { id, workspaceId: context.workspaceId },
    include: { instagramAccount: { select: { workspaceId: true, provider: true, aiSettings: true } } },
  });
  if (!current) return missing();
  const content = steps ?? parseSteps(current.steps) ?? [];
  const usesAi = content.some((step) => step.type === "ai");
  const active = "isActive" in parsed.data ? parsed.data.isActive : current.isActive;
  const pending = active && usesAi ? whatIsMissing(current.instagramAccount.aiSettings) : null;
  if (pending) return fail(pending, 409);
  const silent = active || steps ? await audioProblem(audioIds(content), current.instagramAccount) : null;
  if (silent) return fail(silent, 409);
  const updated = await prisma.flow.updateMany({
    where: { id, workspaceId: context.workspaceId },
    data: { ...rest, ...(steps ? { steps: steps as unknown as Prisma.InputJsonValue } : {}) },
  });
  if (updated.count === 0) return missing();
  const flow = await prisma.flow.findUniqueOrThrow({ where: { id } });
  return NextResponse.json({ success: true, data: flow, clashes: await findClashes(flow) });
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Forbidden", 403);
  const removed = await prisma.flow.deleteMany({
    where: { id: (await params).id, workspaceId: context.workspaceId },
  });
  return removed.count === 0 ? missing() : NextResponse.json({ success: true });
}
