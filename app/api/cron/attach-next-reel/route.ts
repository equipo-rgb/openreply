import { NextRequest, NextResponse } from "next/server";
import { attachPendingNextReels } from "@/lib/automation/attach-next-reel";

/**
 * Engancha las campañas «siguiente reel» a un post real.
 *
 * Instagram no manda webhook al publicar un medio, así que se sondea. En el VPS
 * lo llama el servicio `cron` con `scripts/cron.sh` cada 5 minutos: el bloque
 * `crons` de `vercel.json` no lo lee nadie fuera de Vercel.
 */

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;

  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  const result = await attachPendingNextReels();

  return NextResponse.json({ success: true, data: result });
}
