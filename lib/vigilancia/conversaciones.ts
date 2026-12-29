/**
 * Avisos de las conversaciones automáticas: quién espera a una persona y qué
 * mensajes de una conversación no han salido.
 */
import { prisma } from "@/lib/db/client";
import { readAnswers } from "@/lib/flows/run";
import { getBaseUrl } from "@/lib/env";
import { avisarASlack } from "@/lib/ops/slack";
import type { FalloDM } from "./aviso";

export interface ConversacionPendiente {
  cuenta: string;
  persona: string | null;
  conversacion: string;
  respuestas: string[];
}

// Lo que escribe la gente llega aquí tal cual. Slack lee `<!channel>` o
// `<https://…|texto>` como órdenes, y un salto de línea podría fingir otra
// persona de la lista. Se recorta antes de escapar para no partir un `&lt;`.
function paraSlack(texto: string, maximo = 200) {
  const limpio = texto.replace(/\s+/g, " ").trim();
  const corto = limpio.length > maximo ? `${limpio.slice(0, maximo)}…` : limpio;
  return corto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function textoConversacionesPendientes(lista: ConversacionPendiente[]): string | null {
  if (lista.length === 0) return null;
  const lineas = [
    lista.length === 1
      ? "💬 Una persona espera que le contestes en Instagram:"
      : `💬 ${lista.length} personas esperan que les contestes en Instagram:`,
  ];
  for (const c of lista) {
    const quien = c.persona ? `@${paraSlack(c.persona)}` : "alguien sin nombre visible";
    const dijo = c.respuestas.length
      ? `: ${c.respuestas.map((r) => `«${paraSlack(r)}»`).join(", ")}`
      : "";
    lineas.push(`   • ${quien} a @${paraSlack(c.cuenta)} (${paraSlack(c.conversacion)})${dijo}`);
  }
  return lineas.join("\n");
}

export async function avisarConversacionesPendientes() {
  const pendientes = await prisma.flowRun.findMany({
    where: { status: "HUMAN", handedOffAt: { not: null }, alertedAt: null },
    include: { flow: { select: { name: true } }, instagramAccount: { select: { username: true } } },
    orderBy: { handedOffAt: "asc" },
    take: 20,
  });
  const texto = textoConversacionesPendientes(
    pendientes.map((p) => ({
      cuenta: p.instagramAccount.username,
      persona: p.contactName,
      conversacion: p.flow.name,
      respuestas: readAnswers(p.answers).map((r) => r.value),
    })),
  );
  if (!texto) return;
  const envio = await avisarASlack(texto);
  if (!envio.enviado) {
    // Sin marcar: la siguiente pasada lo vuelve a intentar. El texto no va al
    // log, que lleva lo que ha escrito la gente.
    console.warn(`[vigilancia] ${pendientes.length} conversaciones sin avisar: ${envio.motivo}`);
    return;
  }
  await prisma.flowRun.updateMany({
    where: { id: { in: pendientes.map((p) => p.id) } },
    data: { alertedAt: new Date() },
  });
}

export async function enviosFallidos(desde: Date): Promise<FalloDM[]> {
  const envios = await prisma.flowSend.findMany({
    where: { status: { in: ["FAILED", "UNCONFIRMED"] }, updatedAt: { gt: desde } },
    select: {
      errorMessage: true,
      run: {
        select: {
          flow: { select: { name: true } },
          instagramAccount: { select: { username: true } },
        },
      },
    },
    take: 100,
  });
  return envios.map((e) => ({
    campana: e.run.flow.name,
    cuenta: e.run.instagramAccount.username,
    motivo: e.errorMessage ?? "",
  }));
}

export interface Propuesta {
  cuenta: string;
  persona: string | null;
  respuesta: string | null;
  motivo: string | null;
  aviso: string | null;
}

export function textoPropuestas(lista: Propuesta[], direccion: string): string | null {
  if (lista.length === 0) return null;
  const lineas = [
    lista.length === 1
      ? "🤖 La IA tiene una respuesta esperando tu visto bueno:"
      : `🤖 La IA tiene ${lista.length} respuestas esperando tu visto bueno:`,
  ];
  for (const p of lista) {
    const quien = p.persona ? `@${paraSlack(p.persona)}` : "alguien sin nombre visible";
    const que = p.respuesta ? `«${paraSlack(p.respuesta, 300)}»` : `sin mensaje. ${paraSlack(p.motivo ?? "")}`;
    lineas.push(`   • Para ${quien} (@${paraSlack(p.cuenta)}): ${que}${p.aviso ? ` ⚠️ ${paraSlack(p.aviso)}` : ""}`);
  }
  lineas.push(`Apruébalas, cámbialas o contesta tú: ${direccion}/ai`);
  return lineas.join("\n");
}

export async function avisarPropuestas() {
  const turnos = await prisma.aiTurn.findMany({
    where: { status: "REVIEW", alertedAt: null },
    include: { run: { select: { contactName: true, instagramAccount: { select: { username: true } } } } },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  const texto = textoPropuestas(
    turnos.map((t) => ({
      cuenta: t.run.instagramAccount.username,
      persona: t.run.contactName,
      respuesta: t.reply,
      motivo: t.reason,
      aviso: t.warning,
    })),
    getBaseUrl(),
  );
  if (!texto) return;
  const envio = await avisarASlack(texto);
  if (!envio.enviado) {
    console.warn(`[vigilancia] ${turnos.length} respuestas de la IA sin avisar: ${envio.motivo}`);
    return;
  }
  await prisma.aiTurn.updateMany({
    where: { id: { in: turnos.map((t) => t.id) } },
    data: { alertedAt: new Date() },
  });
}
