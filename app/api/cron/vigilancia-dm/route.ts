import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import {
  construirAviso,
  firmaDelAviso,
  hayQueAvisarPorSilencio,
  lineaDeSilencio,
  type DMRetenido,
  type FalloDM,
  type TokenPorCaducar,
} from "@/lib/vigilancia/aviso";
import { getRedisConnection } from "@/lib/queue/client";
import { avisarASlack } from "@/lib/ops/slack";
import { avisarConversacionesPendientes, avisarPropuestas, avisarReenvios, enviosFallidos } from "@/lib/vigilancia/conversaciones";
import { avisarFormularios } from "@/lib/vigilancia/formularios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// La ventana se solapa a proposito con el intervalo del scheduler (15 min):
// mejor repetir un aviso que perder uno por un desfase de relojes.
const VENTANA_MINUTOS = 20;
const DIAS_AVISO_TOKEN = 7;
// Cuando Instagram limita una cuenta, el worker retiene los DMs en vez de
// marcarlos como fallidos. Una pausa normal dura entre 15 y 30 minutos.
const MINUTOS_RETENIDO = 45;
// Mientras algo siga roto, el mismo aviso no se repite antes de una hora. Un
// aviso que llega cada cuarto de hora se ignora, y entonces deja de avisar.
const SILENCIO_MISMO_AVISO_SEGUNDOS = 60 * 60;
const CLAVE_ULTIMO_AVISO = "vigilancia:ultima-firma";

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const desde = new Date(Date.now() - VENTANA_MINUTOS * 60 * 1000);

  const fallidos = await prisma.dmLog.findMany({
    // `updatedAt` y no `createdAt`: un DM retenido puede acabar fallando horas
    // después del comentario, y ese fallo también cuenta.
    where: { status: "FAILED", updatedAt: { gt: desde } },
    select: {
      errorMessage: true,
      automation: {
        select: { name: true, instagramAccount: { select: { username: true } } },
      },
    },
    take: 100,
  });

  const fallos: FalloDM[] = [
    ...fallidos.map((f) => ({
      campana: f.automation.name,
      cuenta: f.automation.instagramAccount.username,
      motivo: f.errorMessage ?? "",
    })),
    ...(await enviosFallidos(desde)),
  ];

  // Quien ha pedido hablar con una persona va en su propio mensaje: no es un
  // fallo, y no puede quedarse callado porque ya hubiera otro aviso igual.
  await avisarConversacionesPendientes();
  await avisarPropuestas();
  await avisarReenvios();
  await avisarFormularios();

  const haceMinutos = (minutos: number) => new Date(Date.now() - minutos * 60 * 1000);
  const parados = await prisma.dmLog.findMany({
    where: {
      OR: [
        {
          status: "PENDING",
          createdAt: { gt: haceMinutos(48 * 60), lt: haceMinutos(MINUTOS_RETENIDO) },
        },
        { status: "SKIPPED_RATE_LIMIT", updatedAt: { gt: desde } },
      ],
    },
    select: { status: true, instagramAccount: { select: { username: true } } },
    take: 500,
  });
  const retenidos: DMRetenido[] = parados.map((p) => ({
    cuenta: p.instagramAccount.username,
    perdido: p.status === "SKIPPED_RATE_LIMIT",
  }));

  // El token solo se mira en la pasada diaria: avisar cada quince minutos de que
  // algo caduca dentro de una semana es la mejor forma de que se ignore.
  const diario = request.nextUrl.searchParams.get("diario") === "1";
  let tokensPorCaducar: TokenPorCaducar[] = [];
  if (diario) {
    const limite = new Date(Date.now() + DIAS_AVISO_TOKEN * 24 * 60 * 60 * 1000);
    const cuentas = await prisma.instagramAccount.findMany({
      where: { tokenExpiresAt: { lt: limite } },
      select: { username: true, tokenExpiresAt: true },
    });
    tokensPorCaducar = cuentas
      // `tokenExpiresAt` es opcional en el esquema. El filtro de Prisma ya
      // descarta los nulos, pero el tipo no lo sabe y el guardia es gratis.
      .filter((c): c is typeof c & { tokenExpiresAt: Date } => c.tokenExpiresAt !== null)
      .map((c) => ({
        cuenta: c.username,
        dias: Math.max(
          0,
          Math.ceil((c.tokenExpiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
        ),
      }));
  }

  // Silencio en la entrada: el fallo que no hace ruido. Si Meta deja de
  // entregar comentarios no falla ningun DM y todo se ve verde.
  const ahora = new Date();
  const [ultimoEvento, eventosSemanaPrevia] = await Promise.all([
    prisma.webhookEvent.findFirst({ orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.webhookEvent.count({
      where: { createdAt: { gt: new Date(ahora.getTime() - 7 * 24 * 60 * 60 * 1000) } },
    }),
  ]);

  const horasSinEventos = ultimoEvento
    ? (ahora.getTime() - ultimoEvento.createdAt.getTime()) / (60 * 60 * 1000)
    : 0;

  const silencio =
    ultimoEvento !== null &&
    hayQueAvisarPorSilencio({
      horasSinEventos,
      eventosSemanaPrevia,
      horaUtc: ahora.getUTCHours(),
    });

  const avisoFallos = construirAviso({ fallos, tokensPorCaducar, retenidos });
  const aviso = [silencio ? lineaDeSilencio(horasSinEventos) : null, avisoFallos]
    .filter(Boolean)
    .join("\n\n") || null;
  if (!aviso) {
    return NextResponse.json({ success: true, avisado: false, fallos: 0 });
  }

  // Si es exactamente el mismo problema que ya avisamos hace menos de una hora,
  // se calla. Un problema NUEVO cambia la firma y suena enseguida.
  const firma = `${silencio ? "silencio" : ""}|${firmaDelAviso({ fallos, tokensPorCaducar, retenidos })}`;
  try {
    const redis = getRedisConnection();
    const anterior = await redis.get(CLAVE_ULTIMO_AVISO);
    if (anterior === firma) {
      return NextResponse.json({
        success: true,
        avisado: false,
        motivo: "mismo aviso que el anterior, en silencio",
        fallos: fallos.length,
        retenidos: retenidos.length,
      });
    }
    await redis.set(CLAVE_ULTIMO_AVISO, firma, "EX", SILENCIO_MISMO_AVISO_SEGUNDOS);
  } catch (error) {
    // Sin Redis se avisa igual: repetir un aviso es mucho menos grave que
    // callarse uno.
    console.warn(`[vigilancia] no se pudo leer el silencio en Redis: ${String(error)}`);
  }

  const envio = await avisarASlack(aviso);
  if (!envio.enviado) {
    // El aviso no se pierde: sale por el log del contenedor, que es donde mira
    // quien diagnostica.
    console.warn(`[vigilancia] ${envio.motivo}. Aviso sin enviar:\n${aviso}`);
    return NextResponse.json(
      { success: envio.configurado ? false : true, avisado: false, motivo: envio.motivo, fallos: fallos.length, retenidos: retenidos.length },
      { status: envio.configurado ? 502 : 200 },
    );
  }

  return NextResponse.json({
    success: true,
    avisado: true,
    fallos: fallos.length,
    retenidos: retenidos.length,
    tokensPorCaducar: tokensPorCaducar.length,
  });
}
