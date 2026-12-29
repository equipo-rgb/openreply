import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { queueTurn } from "@/lib/flows/ai-queue";
import { OWNER_ANSWERS } from "@/lib/flows/ai-turns";
import { firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

const bodySchema = z.discriminatedUnion("do", [
  z.object({
    do: z.literal("send"),
    reply: z
      .string()
      .trim()
      .refine((text) => new TextEncoder().encode(text).length <= 1000, "El mensaje es demasiado largo para Instagram"),
  }),
  z.object({ do: z.literal("person") }),
  z.object({ do: z.literal("silence") }),
]);

/** Decides about an answer. The worker is the one that sends it. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede aprobar respuestas.", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const choice = parsed.data;
  const where = {
    id: (await params).id,
    status: "REVIEW" as const,
    run: { status: "WAITING" as const, flow: { workspaceId: context.workspaceId } },
  };
  const turn = await prisma.aiTurn.findFirst({ where });
  const gone = "Ya no hace falta: esa persona ha vuelto a escribir o la conversación ha terminado.";
  if (!turn) return fail(gone, 409);
  if (choice.do === "send" && !choice.reply && turn.action !== "exit") return fail("Escribe el mensaje", 400);

  const dueAt = new Date();
  const updated = await prisma.aiTurn.updateMany({
    where,
    data: {
      status: "APPROVED",
      dueAt,
      ...(choice.do === "send"
        ? { reply: choice.reply || null }
        : { action: choice.do, exit: null, reply: null, reason: choice.do === "person" ? OWNER_ANSWERS : turn.reason }),
    },
  });
  if (updated.count === 0) return fail(gone, 409);
  await queueTurn({ id: turn.id, dueAt });
  return NextResponse.json({ success: true });
}
