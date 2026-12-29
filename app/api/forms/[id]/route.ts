import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { firstProblem } from "@/lib/flows/store";
import { changeForm, changeFormSchema } from "@/lib/forms/panel";
import { retryLead } from "@/lib/forms/store";
import { prisma } from "@/lib/db/client";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

async function find({ params }: Params) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede cambiar los formularios.", 403);
  const form = await prisma.leadForm.findFirst({ where: { id: (await params).id, instagramAccount: { workspaceId: context.workspaceId } } });
  return form ?? fail("Ese formulario ya no existe", 404);
}

export async function PATCH(request: NextRequest, params: Params) {
  const form = await find(params);
  if (form instanceof NextResponse) return form;
  const parsed = changeFormSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const outcome = await changeForm(form, parsed.data);
  return "error" in outcome ? fail(outcome.error, 400) : NextResponse.json({ success: true, data: outcome });
}

/** Writes again a plan that did not come out. */
export async function POST(request: NextRequest, params: Params) {
  const form = await find(params);
  if (form instanceof NextResponse) return form;
  const parsed = z.object({ response: z.string().min(1) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Falta decir cuál", 400);
  const own = await prisma.leadResponse.count({ where: { id: parsed.data.response, formId: form.id } });
  const again = own === 1 && (await retryLead(parsed.data.response, form.instagramAccountId));
  return again ? NextResponse.json({ success: true }) : fail("Ese plan ya no está pendiente", 409);
}
