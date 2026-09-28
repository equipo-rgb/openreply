import { prisma } from "@/lib/db/client";
import { getUserMedia, type InstagramMedia } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { avisarASlack } from "@/lib/ops/slack";
import { repartirReeles, type CampanaPendiente } from "@/lib/automation/asignar-reel";

export type AttachNextReelResult = {
  checked: number;
  bound: number;
  expired: number;
  failedAccounts: number;
};

const CADUCIDAD_POR_DEFECTO = 48;

function caducidadHoras(): number {
  const crudo = Number(process.env.PENDING_NEXT_REEL_EXPIRY_HOURS);
  return Number.isFinite(crudo) && crudo > 0 ? crudo : CADUCIDAD_POR_DEFECTO;
}

/**
 * Engancha cada campaña pendiente al reel que le toca.
 *
 * Fuera de la ruta HTTP y con el mismo nombre y sitio que en upstream
 * (`fc94438`), para que traer ese refactor sea un conflicto pequeño.
 */
export async function attachPendingNextReels(): Promise<AttachNextReelResult> {
  const pending = await prisma.automation.findMany({
    where: { pendingNextReel: true },
    orderBy: { createdAt: "asc" },
    include: { instagramAccount: true },
  });

  const byAccount = new Map<
    string,
    { account: (typeof pending)[number]["instagramAccount"]; automations: typeof pending }
  >();
  for (const automation of pending) {
    const key = automation.instagramAccountId;
    const entry = byAccount.get(key);
    if (entry) entry.automations.push(automation);
    else byAccount.set(key, { account: automation.instagramAccount, automations: [automation] });
  }

  let bound = 0;
  let checked = 0;
  let expired = 0;
  const failures: string[] = [];

  for (const { account, automations } of byAccount.values()) {
    checked += automations.length;
    if (!account?.accessToken) continue;

    // Todo el trabajo de esta cuenta va en un único try/catch: si algo revienta
    // a mitad (la llamada a Meta, una escritura en Prisma), esta cuenta se
    // apunta como fallo y el bucle sigue con las demás en vez de tirar el cron
    // entero y perderse el aviso de las que ya se han recorrido.
    try {
      const token = decryptToken(account.accessToken);
      const reeles: InstagramMedia[] = await getUserMedia(token, 25);

      // Los reeles que ya son de otra campaña de esta cuenta: si no se excluyen,
      // una pasada posterior vuelve a repartir un reel que ya tiene dueño.
      const ocupados = await prisma.automation.findMany({
        where: { instagramAccountId: account.id, postId: { not: null } },
        select: { postId: true },
      });

      const campanas: CampanaPendiente[] = automations.map((a) => ({
        id: a.id,
        createdAt: a.createdAt,
        name: a.name,
        cuenta: account.username,
        keywords: a.keywords,
      }));

      const { asignaciones, caducadas: caducadasCuenta } = repartirReeles({
        campanas,
        reeles,
        postIdsOcupados: ocupados.map((o) => o.postId as string),
        ahora: new Date(),
        caducidadHoras: caducidadHoras(),
      });

      for (const asignacion of asignaciones) {
        await prisma.automation.update({
          where: { id: asignacion.automationId },
          data: {
            postId: asignacion.postId,
            postUrl: asignacion.postUrl,
            pendingNextReel: false,
          },
        });
        bound += 1;
      }

      if (caducadasCuenta.length > 0) {
        // Primero el aviso, después apagar. Si el aviso falla se pierde para
        // siempre; si falla el apagado, la campaña sigue con pendingNextReel
        // en true y la próxima pasada del cron la reintenta. Un aviso
        // repetido es mucho menos grave que uno que no llega nunca.
        const lineas = caducadasCuenta.map(
          (c) => `• ${c.name} (@${c.cuenta}), ${c.horas} h esperando un reel que no llegó`
        );
        const aviso = await avisarASlack(
          `Campañas de DM caducadas sin engancharse a ningún reel:\n${lineas.join("\n")}\n\nSe apagan ahora mismo. Si el reel se va a publicar igualmente, hay que crear la campaña otra vez.`
        );
        if (!aviso.enviado) {
          console.error("[attach-next-reel] no se pudo avisar de las caducadas:", aviso.motivo);
        }

        for (const caducada of caducadasCuenta) {
          // Se apaga, no se borra: hay que poder mirar qué se quedó sin reel.
          await prisma.automation.update({
            where: { id: caducada.automationId },
            data: { pendingNextReel: false, isActive: false },
          });
          expired += 1;
        }
      }
    } catch (err) {
      failures.push(account.id);
      console.error("[attach-next-reel] account processing failed", account.id, err);
    }
  }

  return { checked, bound, expired, failedAccounts: failures.length };
}
