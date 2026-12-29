import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { audioIds, audioProblem } from "@/lib/flows/audios";
import { createFlowSchema, findClashes, firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) =>
  NextResponse.json({ success: false, error }, { status });

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  const flows = await prisma.flow.findMany({
    where: { workspaceId: context.workspaceId },
    include: { instagramAccount: { select: { username: true } } },
    orderBy: { createdAt: "desc" },
  });
  const counts = await prisma.flowRun.groupBy({
    by: ["flowId", "status"],
    where: { flowId: { in: flows.map((flow) => flow.id) } },
    _count: { _all: true },
  });
  return NextResponse.json({
    success: true,
    data: flows.map((flow) => ({
      ...flow,
      runs: Object.fromEntries(
        counts.filter((row) => row.flowId === flow.id).map((row) => [row.status, row._count._all])
      ),
    })),
  });
}

export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Forbidden", 403);
  const parsed = createFlowSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const account = await prisma.instagramAccount.findFirst({
    where: { id: parsed.data.instagramAccountId, workspaceId: context.workspaceId },
    select: { id: true, workspaceId: true, provider: true },
  });
  if (!account) return fail("Esa cuenta de Instagram no está en este espacio", 404);
  const { steps, ...rest } = parsed.data;
  const problem = await audioProblem(audioIds(steps), account);
  if (problem) return fail(problem, 409);
  // Always born switched off: turning it on is a separate, deliberate step.
  const flow = await prisma.flow.create({
    data: {
      ...rest,
      workspaceId: context.workspaceId,
      steps: steps as unknown as Prisma.InputJsonValue,
    },
  });
  return NextResponse.json(
    { success: true, data: flow, clashes: await findClashes(flow) },
    { status: 201 }
  );
}
