import type { InstagramMedia } from "@/lib/instagram/provider";
import { matchKeywords } from "@/lib/utils/keyword-matcher";

export type CampanaPendiente = {
  id: string;
  createdAt: Date;
  name: string;
  cuenta: string;
  keywords: string[];
};

export type Asignacion = {
  automationId: string;
  postId: string;
  postUrl: string | null;
};

export type Caducada = {
  automationId: string;
  name: string;
  cuenta: string;
  horas: number;
};

function esReel(media: InstagramMedia): boolean {
  return media.media_product_type === "REELS";
}

/**
 * Si el caption del reel lleva alguna de las palabras clave de la campaña.
 *
 * Reutiliza `matchKeywords` (lib/utils/keyword-matcher.ts) tal cual: ya hace
 * palabra completa, ignora mayúsculas y pliega acentos en los dos lados de la
 * comparación, que es justo lo que pide esta preferencia. Un caption ausente
 * (puede venir vacío desde la Graph API) nunca cuenta como coincidencia.
 */
function captionTienePalabraClave(caption: string | undefined, keywords: string[]): boolean {
  if (!caption) return false;
  if (keywords.length === 0) return false;
  return matchKeywords(caption, keywords, true).matched;
}

/**
 * Reparte los reeles publicados entre las campañas que esperan uno.
 *
 * Cuatro reglas que el bucle original no tenía, y que son las fugas 1, 2 y 3
 * del diseño del reel espejo:
 *
 * 1. Un reel se asigna UNA vez. Sin esto, dos campañas pendientes de la misma
 *    cuenta se enganchan al mismo reel y el siguiente se queda sin campaña.
 * 2. Se reparte por orden de creación de la campaña, para que el resultado no
 *    dependa del orden en que la base devuelva las filas.
 * 3. Una campaña que lleva más de `caducidadHoras` esperando no se engancha:
 *    su reel no llegó a publicarse y engancharla al siguiente que suba
 *    significa contestar con la palabra clave equivocada.
 * 4. Entre los candidatos libres y posteriores a `createdAt`, se prefiere el
 *    que tenga alguna palabra clave de la campaña en su caption (fuga 2): la
 *    mezcla semanal mete 2-3 reels de valor entre la creación de la campaña y
 *    su reel espejo, y el más antiguo posterior ya no es fiable. El CTA del
 *    reel espejo siempre dice la palabra clave en el caption, así que si
 *    ningún candidato la lleva, la campaña sigue esperando en vez de coger el
 *    primero que pille: engancharse al reel equivocado es peor que esperar.
 *
 * Qué cuenta como caducada: se compara el tiempo transcurrido en milisegundos
 * contra `caducidadHoras * 3.600.000`, no las horas ya redondeadas hacia abajo.
 * Así una campaña con, por ejemplo, 48 h 59 m caduca con `caducidadHoras = 48`
 * en vez de colarse por el redondeo. Las `horas` que viajan en el objeto
 * `Caducada` sí van redondeadas hacia abajo: es solo el número que se muestra
 * en el aviso de Slack.
 *
 * Pura a propósito: aquí vive la decisión, y el acceso a la base y a Instagram
 * se queda fuera, que es como se testea el resto del repo.
 */
export function repartirReeles({
  campanas,
  reeles,
  postIdsOcupados,
  ahora,
  caducidadHoras,
}: {
  campanas: CampanaPendiente[];
  reeles: InstagramMedia[];
  postIdsOcupados: string[];
  ahora: Date;
  caducidadHoras: number;
}): { asignaciones: Asignacion[]; caducadas: Caducada[] } {
  const ocupados = new Set(postIdsOcupados);
  const candidatos = reeles
    .filter(esReel)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const porFecha = [...campanas].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  const asignaciones: Asignacion[] = [];
  const caducadas: Caducada[] = [];

  for (const campana of porFecha) {
    const transcurridoMs = ahora.getTime() - campana.createdAt.getTime();
    const horas = Math.floor(transcurridoMs / 3_600_000);
    if (transcurridoMs > caducidadHoras * 3_600_000) {
      caducadas.push({ automationId: campana.id, name: campana.name, cuenta: campana.cuenta, horas });
      continue;
    }

    const reel = candidatos.find(
      (candidato) =>
        !ocupados.has(candidato.id) &&
        new Date(candidato.timestamp) > campana.createdAt &&
        captionTienePalabraClave(candidato.caption, campana.keywords)
    );
    if (!reel) continue;

    ocupados.add(reel.id);
    asignaciones.push({
      automationId: campana.id,
      postId: reel.id,
      postUrl: reel.permalink ?? null,
    });
  }

  return { asignaciones, caducadas };
}

/**
 * Explica por qué NO se puede crear otra campaña pendiente en esta cuenta.
 *
 * Segunda capa de la fuga 1, en la entrada: aunque el cron ya reparte sin
 * repetir, dos campañas esperando en la misma cuenta siguen siendo una
 * adivinanza sobre cuál va con cuál reel. Mejor no llegar ahí.
 */
export function motivoPendienteDuplicada({
  cuenta,
  pendientes,
}: {
  cuenta: string;
  pendientes: { id: string; name: string }[];
}): string | null {
  if (pendientes.length === 0) return null;
  const nombres = pendientes.map((p) => `"${p.name}"`).join(", ");
  return `La cuenta @${cuenta} ya tiene ${pendientes.length} campaña(s) esperando su próximo reel (${nombres}). Publica ese reel antes de crear otra, o manda permitirVariasPendientes: true si de verdad quieres dos.`;
}
