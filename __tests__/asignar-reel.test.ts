import { describe, expect, it } from "vitest";
import { repartirReeles, motivoPendienteDuplicada } from "@/lib/automation/asignar-reel";
import type { InstagramMedia } from "@/lib/meta/client";

function reel(id: string, timestamp: string, caption?: string): InstagramMedia {
  return {
    id,
    media_type: "VIDEO",
    media_product_type: "REELS",
    timestamp,
    caption,
    permalink: `https://instagram.com/reel/${id}`,
  };
}

const AHORA = new Date("2026-09-28T12:00:00Z");

describe("repartirReeles", () => {
  it("da un reel distinto a cada campaña pendiente, por orden de creación", () => {
    const { asignaciones } = repartirReeles({
      campanas: [
        { id: "c1", createdAt: new Date("2026-09-27T09:00:00Z"), name: "Reel A", cuenta: "soymartintoledo", keywords: ["clavea"] },
        { id: "c2", createdAt: new Date("2026-09-27T10:00:00Z"), name: "Reel B", cuenta: "soymartintoledo", keywords: ["claveb"] },
      ],
      reeles: [
        reel("r1", "2026-09-27T20:00:00Z", "Comenta CLAVEA para el link"),
        reel("r2", "2026-09-28T09:00:00Z", "Comenta CLAVEB para el link"),
      ],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([
      { automationId: "c1", postId: "r1", postUrl: "https://instagram.com/reel/r1" },
      { automationId: "c2", postId: "r2", postUrl: "https://instagram.com/reel/r2" },
    ]);
  });

  it("no reutiliza un reel que ya es de otra campaña de pasadas anteriores", () => {
    const { asignaciones } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-27T09:00:00Z"), name: "Reel A", cuenta: "soymartintoledo", keywords: ["clave"] }],
      reeles: [
        reel("r1", "2026-09-27T20:00:00Z", "Comenta CLAVE para el link"),
        reel("r2", "2026-09-28T09:00:00Z", "Comenta CLAVE para el link"),
      ],
      postIdsOcupados: ["r1"],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([
      { automationId: "c1", postId: "r2", postUrl: "https://instagram.com/reel/r2" },
    ]);
  });

  it("deja esperando a la campaña que se queda sin reel libre, sin caducarla todavía", () => {
    const { asignaciones, caducadas } = repartirReeles({
      campanas: [
        { id: "c1", createdAt: new Date("2026-09-28T09:00:00Z"), name: "Reel A", cuenta: "soymartintoledo", keywords: ["clave"] },
        { id: "c2", createdAt: new Date("2026-09-28T09:30:00Z"), name: "Reel B", cuenta: "soymartintoledo", keywords: ["clave"] },
      ],
      reeles: [reel("r1", "2026-09-28T11:00:00Z", "Comenta CLAVE para el link")],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([
      { automationId: "c1", postId: "r1", postUrl: "https://instagram.com/reel/r1" },
    ]);
    expect(caducadas).toEqual([]);
  });

  it("caduca la campaña que lleva más horas que el límite sin engancharse", () => {
    const { asignaciones, caducadas } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-25T09:00:00Z"), name: "Reel A", cuenta: "soymartintoledo", keywords: ["clave"] }],
      reeles: [],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([]);
    expect(caducadas).toEqual([
      { automationId: "c1", name: "Reel A", cuenta: "soymartintoledo", horas: 75 },
    ]);
  });

  it("una campaña caducada no se engancha aunque haya un reel nuevo", () => {
    const { asignaciones, caducadas } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-25T09:00:00Z"), name: "Reel A", cuenta: "soymartintoledo", keywords: ["clave"] }],
      reeles: [reel("r9", "2026-09-28T11:00:00Z", "Comenta CLAVE para el link")],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([]);
    expect(caducadas.map((c) => c.automationId)).toEqual(["c1"]);
  });

  it("no engancha un reel publicado ANTES de crear la campaña, aunque sea el único candidato libre y con la palabra en el caption", () => {
    const { asignaciones } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-28T09:00:00Z"), name: "Reel A", cuenta: "soymartintoledo", keywords: ["clave"] }],
      reeles: [reel("r1", "2026-09-27T08:00:00Z", "Comenta CLAVE para el link")],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([]);
  });

  it("no caduca todavía justo en el borde: espera exactamente igual a caducidadHoras", () => {
    const { caducadas } = repartirReeles({
      campanas: [
        {
          id: "c1",
          createdAt: new Date(AHORA.getTime() - 48 * 3_600_000),
          name: "Reel A",
          cuenta: "soymartintoledo",
          keywords: ["clave"],
        },
      ],
      reeles: [],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(caducadas).toEqual([]);
  });

  it("caduca un minuto después del borde de caducidadHoras", () => {
    const { caducadas } = repartirReeles({
      campanas: [
        {
          id: "c1",
          createdAt: new Date(AHORA.getTime() - (48 * 3_600_000 + 60_000)),
          name: "Reel A",
          cuenta: "soymartintoledo",
          keywords: ["clave"],
        },
      ],
      reeles: [],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(caducadas).toEqual([
      { automationId: "c1", name: "Reel A", cuenta: "soymartintoledo", horas: 48 },
    ]);
  });

  it("ignora los medios que no son reels", () => {
    const foto: InstagramMedia = { id: "f1", media_type: "IMAGE", media_product_type: "FEED", timestamp: "2026-09-27T20:00:00Z" };
    const { asignaciones } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-27T09:00:00Z"), name: "Reel A", cuenta: "soymartintoledo", keywords: ["clave"] }],
      reeles: [foto, reel("r1", "2026-09-27T21:00:00Z", "Comenta CLAVE para el link")],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([
      { automationId: "c1", postId: "r1", postUrl: "https://instagram.com/reel/r1" },
    ]);
  });

  // --- Arreglo 1: el reel se elige por su caption, no solo por ser el primero ---

  it("el reel con la palabra clave en el caption gana aunque haya otro anterior sin ella", () => {
    const { asignaciones } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-27T09:00:00Z"), name: "Reel skills", cuenta: "soymartintoledo", keywords: ["skills"] }],
      reeles: [
        // Reel de valor publicado antes, sin la palabra clave: en el bug
        // real, esto era lo que se colaba entre la creación de la campaña y
        // el reel espejo.
        reel("r1", "2026-09-27T15:00:00Z", "Otro reel de la semana, sin CTA de DM"),
        reel("r2", "2026-09-28T09:00:00Z", "Comenta SKILLS y te mando el link"),
      ],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([
      { automationId: "c1", postId: "r2", postUrl: "https://instagram.com/reel/r2" },
    ]);
  });

  it("sin ninguna coincidencia de palabra clave en los captions, la campaña sigue esperando", () => {
    const { asignaciones, caducadas } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-27T09:00:00Z"), name: "Reel skills", cuenta: "soymartintoledo", keywords: ["skills"] }],
      reeles: [
        reel("r1", "2026-09-27T15:00:00Z", "Un reel sin la palabra clave"),
        reel("r2", "2026-09-28T09:00:00Z", "Otro reel, tampoco la lleva"),
      ],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([]);
    expect(caducadas).toEqual([]);
  });

  it("un caption ausente no rompe el reparto y no cuenta como coincidencia", () => {
    const { asignaciones } = repartirReeles({
      campanas: [{ id: "c1", createdAt: new Date("2026-09-27T09:00:00Z"), name: "Reel skills", cuenta: "soymartintoledo", keywords: ["skills"] }],
      reeles: [
        reel("r1", "2026-09-27T15:00:00Z"), // sin caption
        reel("r2", "2026-09-28T09:00:00Z", "Comenta SKILLS y te mando el link"),
      ],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([
      { automationId: "c1", postId: "r2", postUrl: "https://instagram.com/reel/r2" },
    ]);
  });

  it("dos campañas con palabras clave distintas van cada una a su reel, aunque el orden cronológico las emparejaría al revés", () => {
    const { asignaciones } = repartirReeles({
      campanas: [
        { id: "c1", createdAt: new Date("2026-09-27T09:00:00Z"), name: "Reel skills", cuenta: "soymartintoledo", keywords: ["skills"] },
        { id: "c2", createdAt: new Date("2026-09-27T09:05:00Z"), name: "Reel gemini", cuenta: "soymartintoledo", keywords: ["gemini"] },
      ],
      reeles: [
        // Publicado ANTES, pero es del reel espejo de c2 (gemini).
        reel("r1", "2026-09-27T20:00:00Z", "Comenta GEMINI para el link"),
        // Publicado DESPUÉS, y es el de c1 (skills). Por orden cronológico
        // puro (el bug), c1 se habría llevado r1 y c2 se habría quedado con
        // r2: exactamente la campaña cruzada que describe el arreglo.
        reel("r2", "2026-09-28T09:00:00Z", "Comenta SKILLS para el link"),
      ],
      postIdsOcupados: [],
      ahora: AHORA,
      caducidadHoras: 48,
    });

    expect(asignaciones).toEqual([
      { automationId: "c1", postId: "r2", postUrl: "https://instagram.com/reel/r2" },
      { automationId: "c2", postId: "r1", postUrl: "https://instagram.com/reel/r1" },
    ]);
  });
});

describe("motivoPendienteDuplicada", () => {
  it("no dice nada cuando la cuenta no tiene pendientes", () => {
    expect(motivoPendienteDuplicada({ cuenta: "soymartintoledo", pendientes: [] })).toBeNull();
  });

  it("nombra la campaña que ya está esperando", () => {
    const motivo = motivoPendienteDuplicada({
      cuenta: "soymartintoledo",
      pendientes: [{ id: "c1", name: "Reel skills" }],
    });
    expect(motivo).toContain("Reel skills");
    expect(motivo).toContain("soymartintoledo");
  });
});
