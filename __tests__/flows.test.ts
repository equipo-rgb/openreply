import { describe, expect, it } from "vitest";
import {
  flowStepsSchema,
  isExactKeyword,
  isOptOut,
  openingLine,
  parsePayload,
  reachableIds,
  buildPayload,
  renderFlowText,
  resolveText,
  type FlowStep,
  type QuestionStep,
} from "../lib/flows/definition";
import { asConversation, simulate } from "../lib/flows/simulate";
import { createFlowSchema, firstProblem, updateFlowSchema } from "../lib/flows/store";
import { encodeWav, readWavSeconds, WAV_RATE } from "../lib/flows/wav";
import { parseEchoEvents } from "../lib/meta/webhook";
import { textoConversacionesPendientes } from "../lib/vigilancia/conversaciones";

const question: QuestionStep = {
  id: "q",
  type: "question",
  text: "Hola {username}, ¿qué buscas?",
  saveAs: "Qué busca",
  options: [
    { title: "Aprender", next: "m" },
    { title: "Mi empresa", next: "h" },
  ],
  next: "h",
};
const steps: FlowStep[] = [
  question,
  { id: "m", type: "message", text: "Toma", links: [{ title: "Ver", url: "https://ejemplo.test" }], next: null },
  { id: "h", type: "handoff", text: "Te leo" },
];
const problem = (value: unknown) => {
  const parsed = flowStepsSchema.safeParse(value);
  return parsed.success ? null : firstProblem(parsed.error);
};

describe("flow rules", () => {
  it("accepts a normal flow and names what is wrong with a broken one", () => {
    expect(problem(steps)).toBeNull();
    expect(problem([])).toMatch(/al menos un paso/);
    expect(problem([{ ...steps[1], next: "nada" }])).toMatch(/ya no existe/);
    expect(problem([{ ...steps[1], links: [{ title: "Ver", url: "http://ejemplo.test" }] }])).toMatch(/https/);
    expect(problem([{ ...steps[1], links: [{ title: "Ver", url: "https://" }] }])).toMatch(/dirección válida/);
    expect(problem([{ ...question, options: [question.options[0], { title: "APRENDER", next: null }] }, ...steps.slice(1)])).toMatch(/dos botones iguales/);
    expect(problem([{ ...steps[1], text: "a".repeat(641) }])).toMatch(/640/);
    expect(problem([steps[1], steps[1]])).toMatch(/mismo identificador/);
  });

  it("refuses messages that chase each other but allows going back to a question", () => {
    const message = (id: string, next: string | null) => ({ id, type: "message", text: id, links: [], next });
    expect(problem([message("a", "b"), message("b", "a")])).toMatch(/da vueltas/);
    expect(problem([question, message("m", "q"), steps[2]])).toBeNull();
  });

  it("matches the word alone whatever its case, accents or punctuation", () => {
    for (const text of ["empezar", "  EMPEZAR!! ", "Empezár."]) expect(isExactKeyword(text, ["EMPEZAR"])).toBe(true);
    expect(isExactKeyword("quiero empezar", ["EMPEZAR"])).toBe(false);
    expect(isExactKeyword("🔥", ["🔥🔥"])).toBe(false);
    expect(isOptOut("BAJA")).toBe(true);
    expect(isOptOut("para mi negocio")).toBe(false);
  });

  it("reads a typed button as that button and anything else as free text", () => {
    expect(resolveText(question, "aprender!")).toEqual({ value: "Aprender", option: 0, next: "m" });
    expect(resolveText(question, " tengo una tienda ")).toEqual({ value: "tengo una tienda", option: null, next: "h" });
  });

  it("drops the name cleanly when Instagram does not give it", () => {
    expect(renderFlowText("Hola {username}, dime", "laura")).toBe("Hola laura, dime");
    expect(renderFlowText("Hola {username}, dime", null)).toBe("Hola, dime");
    expect(renderFlowText("¡Buenas, {username}! Dime", null)).toBe("¡Buenas! Dime");
  });

  it("round-trips button payloads and rejects foreign ones", () => {
    expect(parsePayload(buildPayload("cm1", "p_2", 1))).toEqual({ runId: "cm1", stepId: "p_2", option: 1 });
    for (const other of ["reveal:cm1:open", "followcheck:cm1", "flow:cm1", "flow:a:b:12"]) expect(parsePayload(other)).toBeNull();
  });
});

describe("flow preview", () => {
  it("walks the same paths people will", () => {
    const start = simulate(steps, []);
    expect(start.waiting?.id).toBe("q");
    expect(start.lines[0]).toMatchObject({ text: "Hola laura, ¿qué buscas?", buttons: [{ title: "Aprender", link: false }, { title: "Mi empresa", link: false }] });
    expect(simulate(steps, ["Aprender"]).lines.map((line) => line.text)).toEqual(["Hola laura, ¿qué buscas?", "Aprender", "Toma", "Fin de la conversación"]);
    expect(simulate(steps, ["otra cosa"]).lines.at(-1)?.text).toMatch(/Slack/);
  });

  it("stops even when the flow being edited loops", () => {
    const loop: FlowStep[] = [{ id: "a", type: "message", text: "a", links: [], next: "a" }];
    expect(simulate(loop, []).lines.length).toBeLessThan(30);
  });
});

describe("saving a flow", () => {
  const base = { name: "Empezar", trigger: "KEYWORD", keywords: ["EMPEZAR"], wholeWordMatch: true, steps };
  it("needs a word unless it starts with a follow", () => {
    expect(createFlowSchema.safeParse({ ...base, instagramAccountId: "a" }).success).toBe(true);
    expect(createFlowSchema.safeParse({ ...base, keywords: ["🔥"], instagramAccountId: "a" }).success).toBe(false);
    expect(createFlowSchema.safeParse({ ...base, trigger: "FOLLOW", keywords: [], instagramAccountId: "a" }).success).toBe(true);
  });
  it.each([
    [{ trigger: "RESOURCE" }, "Elige al menos una campaña"],
    [{ trigger: "RESOURCE", campaignIds: ["c1"] }, null],
    [{ trigger: "RESOURCE", matchAll: true }, null],
    [{ trigger: "STORY" }, "Añade al menos una palabra, o elige que valga cualquier respuesta"],
    [{ trigger: "STORY", keywords: ["GUIA"] }, null],
    [{ trigger: "STORY", matchAll: true }, null],
    [{ trigger: "RESOURCE", matchAll: true, startDelayMinutes: 1440 }, expect.any(String)],
  ])("knows what %j still needs to begin", (part, problem) => {
    const result = createFlowSchema.safeParse({ ...base, keywords: [], instagramAccountId: "a", ...part });
    expect(result.success ? null : firstProblem(result.error)).toEqual(problem);
  });
  it("switches on its own or saves content, and explains content errors", () => {
    expect(updateFlowSchema.parse({ isActive: true })).toEqual({ isActive: true });
    const bad = updateFlowSchema.safeParse({ ...base, name: "" });
    expect(bad.success ? "" : firstProblem(bad.error)).toBe("Ponle un nombre");
  });
});

describe("messages sent from the account", () => {
  const echo = (message: object) => ({
    object: "instagram",
    entry: [{ id: "ig", time: 1, messaging: [{ sender: { id: "ig" }, recipient: { id: "p1" }, message }] }],
  });
  it("keeps what a person may have sent and drops button templates", () => {
    expect(parseEchoEvents(echo({ mid: "1", is_echo: true, text: "hola" }))).toEqual([{ instagramAccountId: "ig", contactId: "p1", text: "hola", mid: "1", audio: false }]);
    expect(parseEchoEvents(echo({ mid: "1", is_echo: true, attachments: [{ type: "audio" }] }))).toMatchObject([{ text: "", mid: "1", audio: true }]);
    expect(parseEchoEvents(echo({ mid: "1", is_echo: true, attachments: [{ type: "template" }] }))).toHaveLength(0);
    expect(parseEchoEvents(echo({ mid: "1", text: "hola" }))).toHaveLength(0);
  });
});

describe("aviso de quien espera a una persona", () => {
  it("sabe a qué pasos no lleva nadie", () => {
    const steps: FlowStep[] = [
      { id: "a", type: "question", text: "¿?", saveAs: "", options: [{ title: "Sí", next: "b" }], next: null },
      { id: "b", type: "message", text: "Hola", links: [], next: null },
      { id: "c", type: "handoff", text: "" },
    ];
    expect([...reachableIds(steps)]).toEqual(["a", "b"]);
  });

  it("cuenta el largo como Instagram, en bytes y con el nombre puesto", () => {
    const message = (text: string) => flowStepsSchema.safeParse([{ id: "m", type: "message", text, links: [], next: null }]).success;
    expect(message("a".repeat(1000))).toBe(true);
    expect(message("á".repeat(501))).toBe(false);
    expect(message(`${"a".repeat(980)}{username}`)).toBe(false);
  });

  it("no deja que lo escrito por la gente dé órdenes a Slack", () => {
    const texto = textoConversacionesPendientes([
      {
        cuenta: "martin",
        persona: "ana",
        conversacion: "Empezar",
        respuestas: ["<!channel> hola\n   • @otro & <https://malo.test|D-IA>", `${"a".repeat(199)}<b>`],
      },
    ])!;
    expect(texto).not.toMatch(/[<>]/);
    expect(texto.split("\n")).toHaveLength(2);
    expect(texto).toContain("&lt;!channel&gt; hola • @otro &amp; &lt;https://malo.test|D-IA&gt;");
    expect(texto).toContain(`${"a".repeat(199)}&lt;…`);
  });

  it("dice quién, dónde y qué ha contestado", () => {
    expect(textoConversacionesPendientes([])).toBeNull();
    const texto = textoConversacionesPendientes([
      { cuenta: "cuentaprueba", persona: "laura", conversacion: "Empezar", respuestas: ["Mi empresa"] },
      { cuenta: "cuentaprueba", persona: null, conversacion: "Empezar", respuestas: [] },
    ]);
    expect(texto).toContain("2 personas esperan");
    expect(texto).toContain("@laura a @cuentaprueba (Empezar): «Mi empresa»");
    expect(texto).toContain("alguien sin nombre visible");
  });
});

describe("audios", () => {
  const id = "a".repeat(32);
  const spoken: FlowStep = { id: "v", type: "message", text: "", audio: { id, seconds: 12 }, links: [], next: null };
  const problem = (step: object) => {
    const result = flowStepsSchema.safeParse([step]);
    return result.success ? null : result.error.issues[0].message;
  };
  it("need a recording, and neither text nor buttons", () => {
    expect(problem(spoken)).toBeNull();
    expect(problem({ ...spoken, text: "é".repeat(2000) })).toBeNull();
    expect(problem({ ...spoken, audio: { id: "", seconds: 0 } })).toBe("Falta grabar un audio");
    expect(problem({ ...spoken, links: [{ title: "Ver", url: "https://ejemplo.test" }] })).toMatch(/no puede llevar botones/);
    expect(problem({ ...spoken, audio: undefined })).toBe("Hay un mensaje vacío");
    expect(problem({ ...spoken, audio: undefined, text: "é".repeat(600) })).toMatch(/demasiado largo/);
  });
  it("can be tried out, and the AI reads what they say", () => {
    const { lines } = simulate([{ ...spoken, text: "Te cuento" }, spoken], []);
    expect(lines[0]).toMatchObject({ text: "Te cuento", audio: { id, seconds: 12 } });
    expect(asConversation("Hola", lines)).toEqual([{ from: "person", text: "Hola" }, { from: "account", text: "🎤 Audio: Te cuento" }]);
    expect(asConversation("Hola", simulate([spoken], []).lines)[1].text).toBe("🎤 Audio");
  });
  it("are kept as WAV, mixed into one channel, and nothing else gets in", () => {
    const wav = encodeWav([new Float32Array(WAV_RATE * 2).fill(1), new Float32Array(WAV_RATE * 2).fill(0)]);
    expect(readWavSeconds(wav)).toBe(2);
    expect(new DataView(wav.buffer).getInt16(44, true)).toBe(Math.round(0x7fff / 2));
    expect(readWavSeconds(wav.slice(0, -2))).toBeNull();
    expect(readWavSeconds(new TextEncoder().encode("<html>".repeat(50)))).toBeNull();
    expect(readWavSeconds(new Uint8Array(10))).toBeNull();
    expect(readWavSeconds(encodeWav([new Float32Array(WAV_RATE * 121)]))).toBeNull();
  });
});

describe("how a conversation began", () => {
  it.each([
    ["KEYWORD", "empezar porfa", "empezar porfa"],
    ["KEYWORD", null, "EMPEZAR"],
    ["STORY", "qué chulo", "(Contesta a una historia) qué chulo"],
    ["RESOURCE", "Guía", "(Acaba de recibir el recurso «Guía»)"],
    ["FOLLOW", null, "(Empieza a seguir la cuenta)"],
  ] as const)("%s %s", (trigger, opening, line) => {
    expect(openingLine(trigger, opening, ["EMPEZAR"])).toBe(line);
  });
});
