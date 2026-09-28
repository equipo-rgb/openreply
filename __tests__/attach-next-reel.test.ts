/**
 * attachPendingNextReels, el orquestador del cron que engancha campañas
 * pendientes a reeles publicados.
 *
 * Dos cosas que la revisión pidió comprobar por comportamiento y no solo por
 * lectura del diff: que el fallo de una cuenta no le impide a las demás
 * procesarse, y que el aviso de Slack de una campaña caducada sale ANTES de
 * apagarla (para no perder el aviso si el apagado revienta).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockGetUserMedia, mockDecryptToken, mockAvisarASlack } = vi.hoisted(() => ({
  mockPrisma: {
    automation: {
      findMany: vi.fn(),
      update: vi.fn(),
    },
  },
  mockGetUserMedia: vi.fn(),
  mockDecryptToken: vi.fn(),
  mockAvisarASlack: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));

vi.mock("@/lib/meta/client", () => ({
  getUserMedia: mockGetUserMedia,
}));

vi.mock("@/lib/meta/oauth", () => ({
  decryptToken: mockDecryptToken,
}));

vi.mock("@/lib/ops/slack", () => ({
  avisarASlack: mockAvisarASlack,
}));

import { attachPendingNextReels } from "../lib/automation/attach-next-reel";

const AHORA = new Date("2026-09-28T12:00:00.000Z");
const CADUCADA_CREATED_AT = new Date("2026-09-20T00:00:00.000Z"); // > 48h antes de AHORA

function cuenta(id: string, username: string) {
  return { id, username, accessToken: `token_${id}` };
}

function campanaViva(
  id: string,
  cuentaId: string,
  cuentaObj: ReturnType<typeof cuenta>,
  keywords: string[] = ["palabra"]
) {
  return {
    id,
    name: `campana_${id}`,
    createdAt: new Date("2026-09-28T11:00:00.000Z"),
    instagramAccountId: cuentaId,
    instagramAccount: cuentaObj,
    keywords,
  };
}

function campanaCaducada(
  id: string,
  cuentaId: string,
  cuentaObj: ReturnType<typeof cuenta>,
  keywords: string[] = ["palabra"]
) {
  return {
    id,
    name: `campana_${id}`,
    createdAt: CADUCADA_CREATED_AT,
    instagramAccountId: cuentaId,
    instagramAccount: cuentaObj,
    keywords,
  };
}

type FindManyArgs = { where?: { pendingNextReel?: boolean } };
type UpdateArgs = { where: { id: string } };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AHORA);
  vi.clearAllMocks();
  mockDecryptToken.mockImplementation((t: string) => `decrypted_${t}`);
  mockAvisarASlack.mockResolvedValue({ enviado: true });
  // Sin reeles ocupados por defecto.
  mockPrisma.automation.update.mockResolvedValue({});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("attachPendingNextReels", () => {
  it("un fallo de Prisma en una cuenta no impide procesar la siguiente", async () => {
    const cuentaA = cuenta("acc_A", "cuenta_a");
    const cuentaB = cuenta("acc_B", "cuenta_b");

    mockPrisma.automation.findMany.mockImplementation(async (args: FindManyArgs = {}) => {
      // Primera llamada: campañas pendientes (findMany con pendingNextReel).
      if (args?.where?.pendingNextReel === true) {
        return [
          campanaViva("camp_A1", "acc_A", cuentaA, ["palabra"]),
          campanaViva("camp_B1", "acc_B", cuentaB, ["palabra"]),
        ];
      }
      // Llamadas siguientes: reeles ocupados por cuenta. Ninguno ocupado.
      return [];
    });

    mockGetUserMedia.mockResolvedValue([
      {
        id: "reel_1",
        media_type: "VIDEO",
        media_product_type: "REELS",
        timestamp: "2026-09-28T11:30:00.000Z",
        permalink: "https://instagram.com/reel/1",
        caption: "Comenta PALABRA y te mando el link",
      },
    ]);

    // La cuenta A revienta al escribir la asignación; la cuenta B debe
    // procesarse igual y engancharse a su reel.
    mockPrisma.automation.update.mockImplementation(async (args: UpdateArgs) => {
      if (args.where.id === "camp_A1") {
        throw new Error("conexión perdida con la base");
      }
      return {};
    });

    const result = await attachPendingNextReels();

    expect(result.checked).toBe(2);
    expect(result.failedAccounts).toBe(1);
    // La campaña B sí se enganchó pese al fallo de la cuenta A.
    expect(mockPrisma.automation.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "camp_B1" } })
    );
    expect(result.bound).toBe(1);
  });

  it("manda el aviso de Slack de las caducadas antes de apagarlas", async () => {
    const cuentaA = cuenta("acc_A", "cuenta_a");
    const orden: string[] = [];

    mockPrisma.automation.findMany.mockImplementation(async (args: FindManyArgs = {}) => {
      if (args?.where?.pendingNextReel === true) {
        return [campanaCaducada("camp_vieja", "acc_A", cuentaA)];
      }
      return [];
    });

    mockGetUserMedia.mockResolvedValue([]);

    mockAvisarASlack.mockImplementation(async () => {
      orden.push("aviso");
      return { enviado: true };
    });

    mockPrisma.automation.update.mockImplementation(async (args: UpdateArgs) => {
      if (args.where.id === "camp_vieja") {
        orden.push("apagado");
      }
      return {};
    });

    const result = await attachPendingNextReels();

    expect(orden).toEqual(["aviso", "apagado"]);
    expect(result.expired).toBe(1);
    expect(mockAvisarASlack).toHaveBeenCalledWith(expect.stringContaining("campana_camp_vieja"));
  });

  it("si el apagado de una caducada falla tras el aviso, la cuenta se apunta como fallo pero el aviso ya salió", async () => {
    const cuentaA = cuenta("acc_A", "cuenta_a");

    mockPrisma.automation.findMany.mockImplementation(async (args: FindManyArgs = {}) => {
      if (args?.where?.pendingNextReel === true) {
        return [campanaCaducada("camp_vieja", "acc_A", cuentaA)];
      }
      return [];
    });

    mockGetUserMedia.mockResolvedValue([]);
    mockAvisarASlack.mockResolvedValue({ enviado: true });
    mockPrisma.automation.update.mockRejectedValue(new Error("timeout de escritura"));

    const result = await attachPendingNextReels();

    expect(mockAvisarASlack).toHaveBeenCalledTimes(1);
    expect(result.failedAccounts).toBe(1);
    // El apagado falló, así que no debe contarse como caducada resuelta.
    expect(result.expired).toBe(0);
  });
});
