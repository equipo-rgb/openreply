import { NextResponse } from "next/server";
import { listForms } from "@/lib/forms/panel";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ success: true, data: await listForms(context.workspaceId, canManageWorkspace(context.role)) });
}
