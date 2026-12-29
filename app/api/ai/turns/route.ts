import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { readConversation } from "@/lib/flows/ai-turns";
import { findStep, parseSteps } from "@/lib/flows/definition";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

/** Answers waiting for someone's approval, the oldest first. */
export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const turns = await prisma.aiTurn.findMany({
    where: { status: "REVIEW", run: { status: "WAITING", flow: { workspaceId: context.workspaceId } } },
    include: { run: { include: { flow: { select: { name: true } }, instagramAccount: { select: { username: true } } } } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  const data = await Promise.all(
    turns.map(async (turn) => {
      const step = findStep(parseSteps(turn.run.steps) ?? [], turn.stepId);
      return {
        id: turn.id,
        accountId: turn.instagramAccountId,
        accountName: turn.run.instagramAccount.username,
        personId: turn.contactId,
        personName: turn.run.contactName,
        flow: turn.run.flow.name,
        reply: turn.reply ?? "",
        exit: step?.type === "ai" && turn.exit !== null ? (step.options[turn.exit]?.title ?? null) : null,
        reason: turn.reason,
        warning: turn.warning,
        createdAt: turn.createdAt,
        conversation: (await readConversation(turn.instagramAccountId, turn.contactId)).slice(-8),
      };
    })
  );
  return NextResponse.json({ success: true, data });
}
