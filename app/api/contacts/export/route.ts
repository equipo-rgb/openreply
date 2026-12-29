import { NextRequest, NextResponse } from "next/server";
import { toCsv } from "@/lib/contacts/csv";
import { contactFiltersSchema, filterContacts } from "@/lib/contacts/filter";
import { listContacts } from "@/lib/contacts/store";
import { firstProblem } from "@/lib/flows/store";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

/** Whoever the filters find, as a file. */
export async function GET(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Tu usuario no puede descargar los contactos.", 403);
  const filters = contactFiltersSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!filters.success) return fail(firstProblem(filters.error), 400);
  const found = filterContacts(await listContacts(context.workspaceId), filters.data);
  return new NextResponse(toCsv(found), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="contactos-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
