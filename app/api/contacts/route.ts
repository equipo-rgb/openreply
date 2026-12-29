import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { contactFiltersSchema, filterContacts, tagSchema } from "@/lib/contacts/filter";
import { listContacts, tagPeople } from "@/lib/contacts/store";
import { SUGGESTED_TAGS } from "@/lib/flows/tags";
import { firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const PAGE = 50;
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function GET(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  const filters = contactFiltersSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!filters.success) return fail(firstProblem(filters.error), 400);
  const page = Math.max(1, Number.parseInt(request.nextUrl.searchParams.get("page") ?? "1", 10) || 1);

  const everyone = await listContacts(context.workspaceId);
  const found = filterContacts(everyone, filters.data);
  const campaigns = new Map(everyone.flatMap((contact) => contact.resources.map((resource) => [resource.id, resource.name])));
  const accounts = new Map(everyone.map((contact) => [contact.accountId, contact.accountName]));
  const options = (entries: Map<string, string>) =>
    [...entries].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return NextResponse.json({
    success: true,
    data: {
      contacts: found.slice((page - 1) * PAGE, page * PAGE),
      found: found.length,
      total: everyone.length,
      pages: Math.max(1, Math.ceil(found.length / PAGE)),
      tags: [...new Set([...SUGGESTED_TAGS, ...everyone.flatMap((contact) => contact.tags)])],
      campaigns: options(campaigns),
      accounts: options(accounts),
    },
  });
}

const bulkSchema = z.object({ filters: contactFiltersSchema, tag: tagSchema, on: z.boolean() });

/** Puts a tag on everyone the filters find, or takes it off. */
export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede cambiar contactos.", 403);
  const parsed = bulkSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(firstProblem(parsed.error), 400);
  const { filters, tag, on } = parsed.data;
  const people = filterContacts(await listContacts(context.workspaceId), filters);
  await tagPeople(people.map(({ accountId, id }) => ({ accountId, id })), tag, on);
  return NextResponse.json({ success: true, data: { changed: people.length } });
}
