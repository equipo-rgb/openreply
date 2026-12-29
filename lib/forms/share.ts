/**
 * Sends finished forms to a CRM, through whatever the owner has listening
 * (n8n, Make or their own). Off until there is an address to send them to.
 */
import { createHmac } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { decryptToken } from "@/lib/meta/oauth";
import { answerTo, parseContent, readAnswers, told } from "./definition";
import { parsePlan } from "./plan";

export const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("hex");

/** True when there was nothing to send or it got there. */
export async function shareResponse(id: string): Promise<boolean> {
  const response = await prisma.leadResponse.findUnique({
    where: { id },
    include: { form: { include: { instagramAccount: { select: { username: true } } } } },
  });
  const content = parseContent(response?.content);
  // The owner's own trials are nobody's data, and without permission nothing leaves.
  if (!response?.form.webhookUrl || !content || response.status !== "READY" || !response.contactId || !response.acceptedAt) return true;
  const { form } = response;
  const as = response.bookedFor ? "llamada" : response.cancelledAt ? "llamada-anulada" : "plan";
  const state = `${as}:${response.bookedFor?.toISOString() ?? ""}`;
  if (response.sharedAs === state) return true;
  const answers = readAnswers(content, response.answers);
  const base = getBaseUrl().replace(/\/+$/, "");
  const body = JSON.stringify({
    evento: as,
    id: response.id,
    formulario: form.name,
    cuenta: form.instagramAccount.username,
    instagram: response.contactName,
    nombre: answerTo(content, answers, "name"),
    correo: answerTo(content, answers, "email"),
    telefono: answerTo(content, answers, "phone"),
    encaja: response.fits,
    respuestas: told(content, answers).map(({ name, value }) => ({ pregunta: name, respuesta: value })),
    plan: parsePlan(response.plan)?.title ?? "",
    planEnlace: `${base}/plan/${response.token}`,
    ficha: `${base}/contacts/${form.instagramAccountId}/${response.contactId}`,
    llamada: response.bookedFor?.toISOString() ?? null,
    permiso: { fecha: response.acceptedAt.toISOString(), texto: response.acceptedText },
    correosComerciales: response.marketing,
    enviado: response.sentAt?.toISOString() ?? null,
  });
  try {
    const answer = await fetch(form.webhookUrl!, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", ...(form.webhookSecret && { "X-OpenReply-Signature": sign(body, decryptToken(form.webhookSecret)) }) },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  } catch (error) {
    // Said without the answers: this ends up in the logs.
    console.warn(`[Forms] The CRM did not take ${id}:`, error instanceof Error ? error.message : "error");
    // The sweep tries again, also when only the call has changed.
    await prisma.leadResponse.updateMany({ where: { id }, data: { sharedAt: null } });
    return false;
  }
  await prisma.leadResponse.updateMany({ where: { id }, data: { sharedAt: new Date(), sharedAs: state } });
  return true;
}
