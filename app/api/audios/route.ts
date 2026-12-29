/** Keeps a recording made or chosen in the conversation editor. */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { newAudioId } from "@/lib/flows/audios";
import { MAX_WAV_BYTES, readWavSeconds } from "@/lib/flows/wav";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return fail("Unauthorized", 401);
  if (!canManageWorkspace(context.role)) return fail("Forbidden", 403);
  const size = Number(request.headers.get("content-length"));
  // Checked before reading, so that nothing larger ever gets into memory.
  if (!size || size > MAX_WAV_BYTES) return fail("El audio es demasiado largo", 413);
  const data = new Uint8Array(await request.arrayBuffer());
  const seconds = readWavSeconds(data);
  if (seconds === null) return fail("No se ha podido leer el audio", 400);
  const audio = await prisma.flowAudio.create({
    data: { id: newAudioId(), workspaceId: context.workspaceId, data, seconds },
    select: { id: true, seconds: true },
  });
  return NextResponse.json({ success: true, data: audio }, { status: 201 });
}
