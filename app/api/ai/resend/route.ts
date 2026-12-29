import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { wantsResource } from "@/lib/ai/which-resource";
import { prisma } from "@/lib/db/client";
import { chooseResource } from "@/lib/flows/resend";
import { firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

const bodySchema = z.object({
  account: z.string().min(1, "Elige una cuenta"),
  text: z.string().trim().min(1, "Escribe un mensaje").max(2000),
});

/** What would happen with a message, for trying it out. Nothing is sent. */
export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede probar la IA.", 403);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const account = await prisma.instagramAccount.findFirst({
    where: { id: parsed.data.account, workspaceId: context.workspaceId },
    select: { id: true },
  });
  if (!account) return fail("Esa cuenta de Instagram no está en este espacio", 404);
  const { text } = parsed.data;
  const choice = wantsResource(text)
    ? await chooseResource({ instagramAccountId: account.id, contactId: null, said: [text], asked: false })
    : ({ kind: "other" } as const);
  const result = {
    send: () => `Le mandaría el mensaje de tu campaña «${choice.kind === "send" ? choice.resource.name : ""}».`,
    ask: () => `Le pregunto: «${choice.kind === "ask" ? choice.question : ""}».`,
    person: () => "No le contesto y te aviso a ti por Slack.",
    other: () => "No hago nada: no parece que le falte un recurso ni que pida uno.",
  }[choice.kind]();
  return NextResponse.json({ success: true, data: { kind: choice.kind, result } });
}
