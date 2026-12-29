/**
 * A recording, by its secret address. Open on purpose: Instagram downloads it
 * from here without signing in, and nobody can guess the name.
 */
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db/client";

export const dynamic = "force-dynamic";

const NAME = /^([A-Za-z0-9_-]{32})\.wav$/;

export async function GET(request: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const id = NAME.exec((await params).file)?.[1];
  const audio = id ? await prisma.flowAudio.findUnique({ where: { id }, select: { data: true } }) : null;
  if (!audio) return new Response(null, { status: 404 });
  const { data } = audio;
  const headers = {
    "Content-Type": "audio/wav",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex",
  };
  // Safari only plays what it can ask for in pieces.
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (!range || (!range[1] && !range[2])) return new Response(data, { headers });
  const last = data.length - 1;
  const start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), last) : last;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${data.length}` } });
  return new Response(data.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${data.length}` },
  });
}
