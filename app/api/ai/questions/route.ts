import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { answerQuestions, discardQuestions, listQuestions } from "@/lib/ai/questions";
import { firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  return NextResponse.json({ success: true, data: await listQuestions(context.workspaceId) });
}

const ids = z.array(z.string().min(1)).min(1).max(300);
const bodySchema = z.discriminatedUnion("do", [
  z.object({
    do: z.literal("answer"),
    ids,
    question: z.string().trim().min(1, "Falta la pregunta").max(300),
    answer: z.string().trim().min(1, "Escribe la respuesta").max(1000, "Esa respuesta es demasiado larga"),
  }),
  z.object({ do: z.literal("discard"), ids }),
]);

export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede cambiar lo que sabe la IA.", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  if (parsed.data.do === "discard") {
    await discardQuestions(context.workspaceId, parsed.data.ids);
    return NextResponse.json({ success: true });
  }
  const result = await answerQuestions(context.workspaceId, parsed.data.ids, parsed.data.question, parsed.data.answer);
  return "problem" in result ? fail(result.problem, 409) : NextResponse.json({ success: true, data: result });
}
