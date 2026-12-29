/** Someone's own form. Knowing the token is what gives access to it, and only to it. */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { noteRead, readLead, saveLead, sendLead, type Outcome } from "@/lib/forms/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };
const LONGEST_BODY = 100_000;
const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
const tell = (outcome: Outcome) => (outcome.ok ? answer({ success: true }) : answer({ success: false, ...outcome }, outcome.gone ? 410 : 400));

async function read(request: NextRequest): Promise<unknown> {
  const text = await request.text();
  if (text.length > LONGEST_BODY) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function GET(_request: NextRequest, { params }: Params) {
  const lead = await readLead((await params).token);
  return lead ? answer({ success: true, data: lead }) : answer({ success: false, error: "Ese enlace no lleva a ningún plan" }, 404);
}

const saveSchema = z.object({ answers: z.record(z.string(), z.unknown()) });
const sendSchema = saveSchema.extend({ accepted: z.boolean(), marketing: z.boolean() });

export async function PUT(request: NextRequest, { params }: Params) {
  const parsed = saveSchema.safeParse(await read(request));
  if (!parsed.success) return answer({ success: false, error: "No se ha entendido" }, 400);
  return tell(await saveLead((await params).token, parsed.data.answers));
}

export async function POST(request: NextRequest, { params }: Params) {
  const parsed = sendSchema.safeParse(await read(request));
  if (!parsed.success) return answer({ success: false, error: "No se ha entendido" }, 400);
  const { answers, ...permissions } = parsed.data;
  return tell(await sendLead((await params).token, answers, permissions));
}

/** Their plan is on screen. */
export async function PATCH(_request: NextRequest, { params }: Params) {
  await noteRead((await params).token);
  return answer({ success: true });
}
