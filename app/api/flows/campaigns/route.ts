/** The campaigns a conversation can follow, for the picker in its editor. */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const campaigns = await prisma.automation.findMany({
    where: {
      workspaceId: context.workspaceId,
      instagramAccountId: request.nextUrl.searchParams.get("account") ?? "",
    },
    select: { id: true, name: true, keywords: true, isActive: true, openingDmEnabled: true, dmTriggerEnabled: true },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({
    success: true,
    data: campaigns.map(({ openingDmEnabled, dmTriggerEnabled, ...campaign }) => ({
      ...campaign,
      // Without a tap or a message of theirs, Instagram allows nothing more.
      canTalk: openingDmEnabled || dmTriggerEnabled,
    })),
  });
}
