import type { InstagramMedia } from "@/lib/meta/client";

export type CampanaPendiente = {
  id: string;
  createdAt: Date;
  name: string;
  cuenta: string;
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
 * Reparte los reeles publicados entre las campañas que esperan uno.
 *
 * Tres reglas que el bucle original no tenía, y que son las fugas 1 y 3 del
 * diseño del reel espejo:
 *
 * 1. Un reel se asigna UNA vez. Sin esto, dos campañas pendientes de la misma
 *    cuenta se enganchan al mismo reel y el siguiente se queda sin campaña.
 * 2. Se reparte por orden de creación de la campaña, para que el resultado no
 *    dependa del orden en que la base devuelva las filas.
 * 3. Una campaña que lleva más de `caducidadHoras` esperando no se engancha:
 *    su reel no llegó a publicarse y engancharla al siguiente que suba
 *    significa contestar con la palabra clave equivocada.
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
    const horas = Math.floor((ahora.getTime() - campana.createdAt.getTime()) / 3_600_000);
    if (horas > caducidadHoras) {
      caducadas.push({ automationId: campana.id, name: campana.name, cuenta: campana.cuenta, horas });
      continue;
    }

    const reel = candidatos.find(
      (candidato) =>
        !ocupados.has(candidato.id) && new Date(candidato.timestamp) > campana.createdAt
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
