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
      updateMany: vi.fn(),
    },
  },
  mockGetUserMedia: vi.fn(),
  mockDecryptToken: vi.fn(),
  mockAvisarASlack: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));

vi.mock("@/lib/meta/client", async (original) => ({
  ...(await original<typeof import("@/lib/meta/client")>()),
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
  return {
    id,
    username,
    accessToken: `token_${id}`,
    provider: "META",
    metaLogin: "INSTAGRAM",
    instagramId: `ig_${id}`,
    workspaceId: "ws",
    zernioAccountId: null,
  };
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
  mockPrisma.automation.updateMany.mockResolvedValue({ count: 1 });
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
    mockPrisma.automation.updateMany.mockImplementation(async (args: UpdateArgs) => {
      if (args.where.id === "camp_A1") {
        throw new Error("conexión perdida con la base");
      }
      return { count: 1 };
    });

    const result = await attachPendingNextReels();

    expect(result.checked).toBe(2);
    expect(result.failedAccounts).toBe(1);
    // La campaña B sí se enganchó pese al fallo de la cuenta A.
    expect(mockPrisma.automation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "camp_B1", pendingNextReel: true } })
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

  it("no cuenta como enganchada una campaña que otro proceso ya enganchó", async () => {
    const cuentaA = cuenta("acc_A", "cuenta_a");
    mockPrisma.automation.findMany.mockImplementation(async (args: FindManyArgs = {}) =>
      args?.where?.pendingNextReel === true ? [campanaViva("camp_1", "acc_A", cuentaA)] : []
    );
    mockGetUserMedia.mockResolvedValue([
      {
        id: "reel_1",
        media_type: "VIDEO",
        media_product_type: "REELS",
        timestamp: "2026-09-28T11:30:00.000Z",
        permalink: "https://instagram.com/reel/1",
        caption: "Comenta PALABRA",
      },
    ]);
    mockPrisma.automation.updateMany.mockResolvedValue({ count: 0 });

    const result = await attachPendingNextReels();

    expect(result).toEqual({ checked: 1, bound: 0, expired: 0, failedAccounts: 0 });
  });

  it("con caducar: false (el worker) no apaga ni avisa de una campaña vieja", async () => {
    const cuentaA = cuenta("acc_A", "cuenta_a");
    mockPrisma.automation.findMany.mockImplementation(async (args: FindManyArgs = {}) =>
      args?.where?.pendingNextReel === true
        ? [campanaCaducada("camp_vieja", "acc_A", cuentaA)]
        : []
    );
    mockGetUserMedia.mockResolvedValue([]);

    const result = await attachPendingNextReels({ caducar: false });

    expect(mockAvisarASlack).not.toHaveBeenCalled();
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
    expect(result.expired).toBe(0);
  });
});
