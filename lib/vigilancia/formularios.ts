/** Avisos de los formularios: llamadas reservadas y planes que no han salido. */
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { answerTo, parseContent, readAnswers } from "@/lib/forms/definition";
import { avisarASlack } from "@/lib/ops/slack";
import { paraSlack } from "./conversaciones";

const casa = () => getBaseUrl().replace(/\/+$/, "");
const persona = (nombre: string | null) => (nombre ? `@${paraSlack(nombre)}` : "alguien sin nombre visible");
const ZONA = process.env.QUIET_HOURS_TIMEZONE || "Europe/Madrid";
const cuando = (fecha: Date) => new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: ZONA }).format(fecha);

const ICONO = { reservada: "📅", cambiada: "🔄", anulada: "❌" } as const;

/** A quien coge la llamada: quién es, cuándo y dónde leer lo que ha contado. */
export async function avisarLlamada(id: string, que: keyof typeof ICONO) {
  const lead = await prisma.leadResponse.findUnique({ where: { id }, include: { instagramAccount: { select: { username: true } } } });
  if (!lead) return;
  const contenido = parseContent(lead.content);
  const nombre = contenido ? answerTo(contenido, readAnswers(contenido, lead.answers), "name") : "";
  const quien = `${nombre ? `${paraSlack(nombre, 60)} (${persona(lead.contactName)})` : persona(lead.contactName)}${lead.contactId ? "" : ", que es una prueba,"}`;
  const texto = [
    que === "anulada" ? `${ICONO.anulada} ${quien} ha anulado su llamada.` : `${ICONO[que]} ${quien} ${que === "cambiada" ? "ha cambiado su llamada al" : "ha reservado una llamada para el"} ${lead.bookedFor ? cuando(lead.bookedFor) : "día que ha elegido"}.`,
    ...(lead.contactId ? [`   Lo que ha contado y su plan: ${casa()}/contacts/${lead.instagramAccountId}/${lead.contactId}`] : []),
  ].join("\n");
  const envio = await avisarASlack(texto);
  if (!envio.enviado) console.warn(`[vigilancia] Llamada ${que} sin avisar: ${envio.motivo}`);
}

/** Quien ha terminado el formulario y sigue sin plan: lo está esperando. */
export async function avisarFormularios() {
  const atascados = await prisma.leadResponse.findMany({
    where: { status: "FAILED", alertedAt: null },
    include: { instagramAccount: { select: { username: true } } },
    orderBy: { sentAt: "asc" },
    take: 20,
  });
  if (atascados.length === 0) return;
  const texto = [
    atascados.length === 1 ? "📝 Un plan de acción no ha salido y la persona lo está esperando:" : `📝 ${atascados.length} planes de acción no han salido y los están esperando:`,
    ...atascados.map((lead) => `   • ${persona(lead.contactName)} a @${paraSlack(lead.instagramAccount.username)}: ${paraSlack(lead.problem ?? "")}`),
    `   Míralo aquí: ${casa()}/forms`,
  ].join("\n");
  const envio = await avisarASlack(texto);
  if (!envio.enviado) {
    console.warn(`[vigilancia] ${atascados.length} planes sin avisar: ${envio.motivo}`);
    return;
  }
  await prisma.leadResponse.updateMany({ where: { id: { in: atascados.map(({ id }) => id) } }, data: { alertedAt: new Date() } });
}
