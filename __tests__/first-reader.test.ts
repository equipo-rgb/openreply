import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const think = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/think", async (original) => ({ ...(await original<typeof import("../lib/ai/think")>()), think }));
vi.mock("@/lib/db/client", () => ({ prisma: {} }));

import { decideNext, settle } from "../lib/ai/decide";
import { parseReading, questionsFor, readFirst, stateFor, type Reading } from "../lib/ai/jev";
import { finishConnection, readerKeyOf, readTrip, startConnection } from "../lib/ai/openrouter";
import { decryptToken } from "../lib/meta/oauth";

const step = { text: "Averigua si quiere aprender o es para su empresa", ask: [], options: [{ title: "Quiere aprender" }, { title: "Tiene empresa" }] };
const answers = (choice: string, sure: number, { asks = 0, tells = 0, tricks = 0 } = {}) => ({
  accion: { type: "choice", choice, probabilities: { [choice]: sure }, confidence: sure },
  pregunta: { type: "noul", noul: asks },
  cuenta: { type: "noul", noul: tells },
  engano: { type: "noul", noul: tricks },
  interes: { type: "score", score: 1.9, probabilities: { "0": 0.05, "1": 0.05, "2": 0.9 } },
});
const reading = (choice: string, sure: number, more = {}) => parseReading(answers(choice, sure, more), step as never) as Reading;
const fetchMock = vi.fn();

beforeEach(() => {
  process.env.ENCRYPTION_KEY = "0123456789abcdef".repeat(4);
  process.env.NEXTAUTH_URL = "https://dm.ejemplo.test";
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  fetchMock.mockReset();
  think.mockReset().mockResolvedValue({ action: "reply", message: "Hola" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const says = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

describe("what the first reader is told", () => {
  it("never how to reach the person", () => {
    const state = JSON.stringify(
      stateFor(step as never, [{ from: "person", text: "soy @ana.lopez, ana@clinica.es o +34 612 34 56 78" }], [{ name: "Correo", value: "ana@clinica.es" }])
    );
    expect(state).not.toMatch(/ana|612|clinica\.es/);
    expect(state).toContain("(correo)");
  });

  it("gives it one way out per exit, and the three things that are not an exit", () => {
    expect(Object.keys(questionsFor(step as never).accion.criteria)).toEqual(["camino_1", "camino_2", "conversar", "persona", "callar"]);
  });
});

describe("what is taken from its answer", () => {
  it("the exit, how sure it is and how interested they seem", () => {
    expect(reading("camino_2", 0.97)).toMatchObject({ action: "exit", exit: 1, sure: 0.97, interest: { level: "HIGH", sure: 0.9 } });
    expect(reading("callar", 0.9)).toMatchObject({ action: "silence", exit: null });
  });

  it("nothing when something is missing, refused or made up", () => {
    const good = answers("camino_1", 0.99);
    expect(parseReading({ ...good, engano: { type: "refusal" } }, step as never)).toBeNull();
    expect(parseReading({ ...good, pregunta: undefined }, step as never)).toBeNull();
    expect(parseReading(answers("camino_9", 0.99), step as never)).toBeNull();
    expect(parseReading({ ...good, accion: { type: "choice", choice: "camino_1", probabilities: {} } }, step as never)).toBeNull();
    expect(parseReading(null, step as never)).toBeNull();
  });
});

describe("what it settles without Claude", () => {
  it("only what it sees clearly", () => {
    expect(settle(reading("camino_1", 0.97))).toBe("exit");
    expect(settle(reading("camino_1", 0.6))).toBeNull();
    expect(settle(reading("callar", 0.97))).toBe("silence");
    expect(settle(reading("callar", 0.7))).toBeNull();
    expect(settle(reading("persona", 0.97))).toBe("person");
    expect(settle(reading("conversar", 1))).toBeNull();
  });

  it("nobody is sent on without words after asking or telling something", () => {
    expect(settle(reading("camino_1", 0.99, { asks: 0.9 }))).toBeNull();
    expect(settle(reading("camino_1", 0.99, { tells: 0.9 }))).toBeNull();
  });

  it("with no money left for Claude it takes people on, but not whoever is playing tricks", () => {
    expect(settle(reading("camino_1", 0.75, { tells: 0.9 }), true)).toBe("exit");
    expect(settle(reading("camino_1", 0.99, { tricks: 0.9 }), true)).toBeNull();
    expect(settle(reading("camino_1", 0.5), true)).toBeNull();
    expect(settle(reading("callar", 0.75), true)).toBeNull();
  });
});

describe("who decides", () => {
  const onRead = vi.fn(async () => {});
  const ask = (more = {}) =>
    decideNext({ readerKey: "llave", claudeCanAfford: true, onRead, step, lines: [{ from: "person", text: "la de aprender" }], tags: [], ...more } as never);
  beforeEach(() => onRead.mockClear());

  it("the reader, and Claude is not even asked", async () => {
    says({ answers: answers("camino_1", 0.97), usage: { cost: 0.00006 } });
    const { decision, silent } = await ask();
    expect(decision).toMatchObject({ action: "exit", exit: 0, message: "", interest: null, warning: null });
    expect(silent).toBe(true);
    expect(think).not.toHaveBeenCalled();
    expect(onRead).toHaveBeenCalledWith(60, true);
  });

  it("Claude, when the reader doubts, fails or is not connected", async () => {
    says({ answers: answers("camino_1", 0.5), usage: { cost: 0.00006 } });
    expect((await ask()).silent).toBe(false);
    expect(onRead).toHaveBeenLastCalledWith(60, false);
    says({ error: { code: 402 } }, 402);
    await ask();
    fetchMock.mockRejectedValueOnce(new Error("sin red"));
    await ask();
    await ask({ readerKey: null });
    expect(think).toHaveBeenCalledTimes(4);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("Claude too when they have just arrived and have said nothing new", async () => {
    await ask({ lines: [{ from: "account", text: "Buenas" }] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(think).toHaveBeenCalledOnce();
  });

  it("with the day's money gone, the reader alone or a person", async () => {
    says({ answers: answers("camino_2", 0.8, { tells: 0.9 }), usage: { cost: 0.00006 } });
    expect((await ask({ claudeCanAfford: false })).decision).toMatchObject({ action: "exit", exit: 1, interest: { level: "HIGH" } });
    says({ answers: answers("conversar", 0.9), usage: { cost: 0.00006 } });
    await expect(ask({ claudeCanAfford: false })).rejects.toThrow("gasto máximo");
    await expect(ask({ claudeCanAfford: false, readerKey: null })).rejects.toThrow("gasto máximo");
    expect(think).not.toHaveBeenCalled();
  });

  it("asks only where nothing is kept, and never leaves the key in the logs", async () => {
    fetchMock.mockRejectedValueOnce(new Error("Bearer llave"));
    await readFirst({ key: "llave", step: step as never, lines: [{ from: "person", text: "hola" }], onCost: async () => {} });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).provider).toEqual({ zdr: true });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("llave");
  });
});

describe("connecting it with a button", () => {
  it("only the browser that left can come back, in time and once checked", () => {
    const { url, cookie } = startConnection("a1", "w1", "cuentaprueba");
    const query = new URL(url).searchParams;
    expect(query.get("callback_url")).toBe("https://dm.ejemplo.test/api/ai/openrouter/callback");
    expect(query.get("code_challenge_method")).toBe("S256");
    expect(query.get("limit")).toBe("5");
    const state = query.get("state");
    const trip = readTrip(cookie, state);
    expect(trip).toMatchObject({ accountId: "a1", workspaceId: "w1" });
    expect(url).not.toContain(trip!.verifier);
    expect(readTrip(cookie, "otro")).toBeNull();
    expect(readTrip(undefined, state)).toBeNull();
    expect(readTrip("inventada", state)).toBeNull();
    expect(readTrip(cookie, state, Date.now() + 11 * 60_000)).toBeNull();
  });

  it("the key is kept encrypted and read back", async () => {
    says({ key: "sk-or-v1-inventada" });
    const kept = await finishConnection("codigo", "verificador");
    expect(kept).not.toContain("inventada");
    expect(decryptToken(kept!)).toBe("sk-or-v1-inventada");
    expect(readerKeyOf({ openrouterKey: kept })).toBe("sk-or-v1-inventada");
    expect(readerKeyOf({ openrouterKey: "estropeada" })).toBeNull();
    expect(readerKeyOf(null)).toBeNull();
    says({ error: "x" }, 403);
    expect(await finishConnection("codigo", "verificador")).toBeNull();
  });
});
