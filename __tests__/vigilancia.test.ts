import { describe, expect, it } from "vitest";
import {
  construirAviso,
  firmaDelAviso,
  hayQueAvisarPorSilencio,
} from "@/lib/vigilancia/aviso";

describe("construirAviso", () => {
  it("no avisa cuando no hay nada que contar", () => {
    expect(construirAviso({ fallos: [], tokensPorCaducar: [] })).toBeNull();
  });

  it("agrupa los fallos por motivo, en vez de una línea por persona", () => {
    const aviso = construirAviso({
      fallos: [
        { campana: "Skills", cuenta: "soymartintoledo", motivo: "límite por hora alcanzado" },
        { campana: "Skills", cuenta: "soymartintoledo", motivo: "límite por hora alcanzado" },
        { campana: "Skills", cuenta: "soymartintoledo", motivo: "token caducado" },
      ],
      tokensPorCaducar: [],
    });
    expect(aviso).toContain("3 DMs fallidos");
    expect(aviso).toMatch(/2.*límite por hora/);
    expect(aviso).toMatch(/1.*token caducado/);
  });

  it("avisa de un token a punto de caducar aunque no haya fallos", () => {
    const aviso = construirAviso({
      fallos: [],
      tokensPorCaducar: [{ cuenta: "paurodriguez.ia", dias: 3 }],
    });
    expect(aviso).toContain("paurodriguez.ia");
    expect(aviso).toContain("3 días");
  });

  it("un motivo vacío no se cuela como línea en blanco", () => {
    const aviso = construirAviso({
      fallos: [{ campana: "X", cuenta: "y", motivo: "" }],
      tokensPorCaducar: [],
    });
    expect(aviso).toContain("sin motivo registrado");
  });
});

describe("firmaDelAviso", () => {
  it("no cambia porque haya más fallos del mismo tipo", () => {
    const uno = firmaDelAviso({
      fallos: [{ campana: "A", cuenta: "m", motivo: "no acepta mensajes" }],
      tokensPorCaducar: [],
    });
    const varios = firmaDelAviso({
      fallos: [
        { campana: "A", cuenta: "m", motivo: "no acepta mensajes" },
        { campana: "B", cuenta: "p", motivo: "no acepta mensajes" },
      ],
      tokensPorCaducar: [],
    });
    expect(uno).toBe(varios);
  });

  it("cambia cuando aparece un problema distinto", () => {
    const antes = firmaDelAviso({
      fallos: [{ campana: "A", cuenta: "m", motivo: "no acepta mensajes" }],
      tokensPorCaducar: [],
    });
    const despues = firmaDelAviso({
      fallos: [
        { campana: "A", cuenta: "m", motivo: "no acepta mensajes" },
        { campana: "A", cuenta: "m", motivo: "token caducado" },
      ],
      tokensPorCaducar: [],
    });
    expect(antes).not.toBe(despues);
  });
});

describe("ruido del destinatario", () => {
  it("no avisa cuando todos los fallos son cosa del destinatario", () => {
    const aviso = construirAviso({
      fallos: [
        { campana: "A", cuenta: "m", motivo: "Meta API Error 551: This person isn't available right now" },
        { campana: "A", cuenta: "m", motivo: "Message is outside of allowed window" },
      ],
      tokensPorCaducar: [],
    });
    expect(aviso).toBeNull();
  });

  it("avisa del fallo real y resume los ignorados en una línea", () => {
    const aviso = construirAviso({
      fallos: [
        { campana: "A", cuenta: "m", motivo: "Meta API Error 190: token caducado" },
        { campana: "A", cuenta: "m", motivo: "Message is outside of allowed window" },
        { campana: "A", cuenta: "m", motivo: "Requested user cannot be found" },
      ],
      tokensPorCaducar: [],
    });
    expect(aviso).toContain("190");
    expect(aviso).toContain("2 más por ajustes del destinatario");
    expect(aviso).not.toContain("allowed window");
  });

  it("un error desconocido sí avisa: callarse lo que no entendemos es peor", () => {
    const aviso = construirAviso({
      fallos: [{ campana: "A", cuenta: "m", motivo: "Algo raro que nadie ha visto antes" }],
      tokensPorCaducar: [],
    });
    expect(aviso).toContain("Algo raro");
  });
});

describe("silencio anormal en la entrada", () => {
  it("no avisa si nunca ha habido actividad: un sistema recién montado no está roto", () => {
    expect(
      hayQueAvisarPorSilencio({ horasSinEventos: 30, eventosSemanaPrevia: 0, horaUtc: 12 }),
    ).toBe(false);
  });

  it("no avisa de madrugada: nadie comenta a las cuatro de la mañana", () => {
    expect(
      hayQueAvisarPorSilencio({ horasSinEventos: 8, eventosSemanaPrevia: 500, horaUtc: 3 }),
    ).toBe(false);
  });

  it("avisa si había tráfico y lleva horas muerto en horario normal", () => {
    expect(
      hayQueAvisarPorSilencio({ horasSinEventos: 6, eventosSemanaPrevia: 500, horaUtc: 11 }),
    ).toBe(true);
  });

  it("no avisa por un hueco corto: los comentarios van a rachas", () => {
    expect(
      hayQueAvisarPorSilencio({ horasSinEventos: 2, eventosSemanaPrevia: 500, horaUtc: 11 }),
    ).toBe(false);
  });
});

describe("DMs retenidos", () => {
  const base = { fallos: [], tokensPorCaducar: [] };

  it("avisa de los que no salen y de los perdidos por separado", () => {
    const aviso = construirAviso({
      ...base,
      retenidos: [
        { cuenta: "soymartintoledo", perdido: false },
        { cuenta: "soymartintoledo", perdido: false },
        { cuenta: "paurodriguez.ia", perdido: true },
      ],
    });
    expect(aviso).toMatch(/2 DMs llevan más de 45 minutos.*@soymartintoledo/);
    expect(aviso).toMatch(/1 DMs se han dado por perdidos.*@paurodriguez\.ia/);
  });

  it("no repite el aviso porque cambie el número, sí porque cambie el problema", () => {
    const uno = firmaDelAviso({ ...base, retenidos: [{ cuenta: "a", perdido: false }] });
    const dos = firmaDelAviso({
      ...base,
      retenidos: [{ cuenta: "a", perdido: false }, { cuenta: "a", perdido: false }],
    });
    const perdido = firmaDelAviso({ ...base, retenidos: [{ cuenta: "a", perdido: true }] });
    expect(dos).toBe(uno);
    expect(perdido).not.toBe(uno);
  });

  it("calla el 551 con el formato nuevo del error", () => {
    expect(
      construirAviso({
        ...base,
        fallos: [{ campana: "x", cuenta: "a", motivo: "MetaApiError 551: no" }],
      })
    ).toBeNull();
  });
});
