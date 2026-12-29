import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { tagSchema } from "@/lib/contacts/filter";
import { LEVELS } from "@/lib/contacts/interest";
import { listContacts, readHistory, savePerson } from "@/lib/contacts/store";
import { knownTags } from "@/lib/flows/tags";
import { formsOf } from "@/lib/forms/person";
import { firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ account: string; person: string }> };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

async function find(workspaceId: string, { params }: Params) {
  const { account: accountId, person: personId } = await params;
  const [contact] = await listContacts(workspaceId, { accountId, personId });
  return contact;
}

export async function GET(_request: NextRequest, params: Params) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  const contact = await find(context.workspaceId, params);
  if (!contact) return fail("No hay nadie con esos datos", 404);
  const [history, tags, forms] = await Promise.all([
    readHistory(contact.accountId, contact.id),
    knownTags(contact.accountId),
    formsOf(contact.accountId, contact.id),
  ]);
  return NextResponse.json({ success: true, data: { contact, history, tags, forms } });
}

const saveSchema = z.object({
  tags: z.array(tagSchema).max(20, "Como mucho 20 etiquetas").transform((tags) => [...new Set(tags)]).optional(),
  interest: z.enum(LEVELS).nullable().optional(),
  note: z.string().trim().max(2000, "La nota es demasiado larga").transform((note) => note || null).optional(),
});

export async function PATCH(request: NextRequest, params: Params) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede cambiar contactos.", 403);
  const parsed = saveSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const contact = await find(context.workspaceId, params);
  if (!contact) return fail("No hay nadie con esos datos", 404);
  await savePerson(contact.accountId, contact.id, parsed.data);
  return NextResponse.json({ success: true, data: { contact: await find(context.workspaceId, params) } });
}
