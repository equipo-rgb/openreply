/**
 * The AI inside a conversation and the contacts list, on a real Postgres and
 * against a fake Claude that answers over HTTP. Skipped without
 * TEST_DATABASE_URL. Uses its own throwaway schema.
 */
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../app/generated/prisma/client";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const MIGRATIONS = path.join(__dirname, "..", "prisma", "migrations");
const schema = `ai_${randomBytes(4).toString("hex")}`;

const state = vi.hoisted(() => {
  process.env.ENCRYPTION_KEY ??= "0123456789abcdef".repeat(4);
  return {
    db: undefined as unknown as import("../app/generated/prisma/client").PrismaClient,
    jobs: [] as Array<{ turnId: string; delay: number; resendId?: string }>,
    redis: new Map<string, string>(),
  };
});
const voice = vi.hoisted(() => ({ download: vi.fn(), transcribe: vi.fn() }));
const send = vi.hoisted(() => ({ text: vi.fn(), links: vi.fn(), slack: vi.fn() }));

vi.mock("@/lib/db/client", () => ({ get prisma() { return state.db; } }));
vi.mock("@/lib/voice/whisper", () => ({ download: voice.download, transcribe: voice.transcribe }));
vi.mock("@/lib/ops/slack", () => ({ avisarASlack: send.slack }));
vi.mock("@/lib/queue/client", () => ({
  AI_TURN_JOB_NAME: "ai-turn",
  MESSAGE_JOB_NAME: "process-message",
  VOICE_QUEUE: "voice-notes",
  messageJobId: (account: string, id: string) => `${account}_${id}`,
  getDMQueue: () => ({
    add: async (_name: string, data: { turnId: string }, options: { delay: number }) => state.jobs.push({ ...data, delay: options.delay }),
  }),
  getRedisConnection: () => ({
    set: async (key: string, value: string) => state.redis.set(key, value),
    exists: async (key: string) => (state.redis.has(key) ? 1 : 0),
  }),
}));
vi.mock("@/lib/instagram/provider", () => ({
  createInstagramContext: async () => ({ provider: "META", instagramId: "ig" }),
  hasInstagramCredentials: () => true,
  getUserFollowStatus: async () => true,
  resolveRecipientName: async () => "laura",
  sendDirectMessage: send.text,
  sendDirectMessageWithLinkButton: send.links,
  sendDirectMessageWithReplyButtons: vi.fn(),
}));

import { filterContacts, contactFiltersSchema } from "../lib/contacts/filter";
import { listContacts, readHistory, savePerson, tagPeople } from "../lib/contacts/store";
import { handleAiTurn, sweepAiTurns } from "../lib/flows/ai-turns";
import { pauseAfterHumanReplies } from "../lib/flows/human-reply";
import { handleFlowMessage, readAnswers } from "../lib/flows/run";
import { knownTags } from "../lib/flows/tags";
import { RateLimitError } from "../lib/meta/client";
import { openResend, settleResend, sweepResends } from "../lib/flows/resend";
import { recipientTokens } from "../lib/tracking/server";
import { listen } from "../lib/voice/worker";

const STEPS = [
  {
    id: "ia", type: "ai", text: "Averigua si quiere aprender o tiene empresa",
    options: [{ title: "Quiere aprender", next: "curso" }, { title: "Tiene empresa", next: "yo" }],
    maxMessages: 3, next: "yo",
  },
  { id: "curso", type: "message", text: "Aquí lo tienes", links: [{ title: "Ver", url: "https://ejemplo.test" }], next: null, tag: "Quiere aprender" },
  { id: "yo", type: "handoff", text: "Te leo" },
];

interface Answer {
  status?: number;
  stop?: string;
  action?: string;
  exit?: number;
  message?: string;
  learned?: Array<{ name: string; value: string }>;
  tags?: string[];
}
/** What the fake Claude says next, and everything it has been asked. */
let answers: Answer[] = [];
let asked: Array<{ model: string; system: Array<{ text: string }>; messages: Array<{ content: string }> }> = [];
let whileThinking: (() => Promise<unknown>) | null = null;
let server: Server;

let person = "";
let count = 0;
const write = (text: string, inputId = `mid_${++count}`) =>
  handleFlowMessage({ instagramAccountId: "ig", accountConnectionId: "a1", contactId: person, inputId, lastAttempt: false, text, receivedAt: new Date() });
const run = () => state.db.flowRun.findFirstOrThrow({ where: { contactId: person }, orderBy: { createdAt: "desc" }, include: { sends: true } });
const turns = () => state.db.aiTurn.findMany({ where: { contactId: person }, orderBy: { createdAt: "asc" } });
const sent = () => send.text.mock.calls.map((call) => call[0].message);
const tune = (data: object) => state.db.aiSettings.update({ where: { instagramAccountId: "a1" }, data });
/** The wait is over: the job of the latest turn runs now. */
async function due(lastAttempt = false) {
  const last = (await turns()).at(-1)!;
  if (last.status === "WAITING") await state.db.aiTurn.update({ where: { id: last.id }, data: { dueAt: new Date() } });
  await handleAiTurn({ turnId: last.id, lastAttempt });
}

describe.skipIf(!DATABASE_URL)("the AI in a conversation, on a real Postgres", () => {
  let sql: Client;
  beforeAll(async () => {
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (part) => (body += part));
      request.on("end", async () => {
        if (request.url === "/v1/oauth/token") {
          response.writeHead(200, { "content-type": "application/json" });
          return response.end(JSON.stringify({ access_token: "pase", token_type: "Bearer", expires_in: 600 }));
        }
        asked.push(JSON.parse(body));
        const { status = 200, stop = "end_turn", ...answer } = answers.shift() ?? { action: "reply", message: "¿Qué te gustaría hacer?" };
        await whileThinking?.();
        response.writeHead(status, { "content-type": "application/json" });
        if (status !== 200) return response.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "roto" } }));
        response.end(
          JSON.stringify({
            id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-6", stop_reason: stop, stop_sequence: null,
            content: [{ type: "text", text: JSON.stringify({ exit: 0, message: "", learned: [], tags: [], reason: "porque sí", ...answer }) }],
            usage: { input_tokens: 1000, output_tokens: 100 },
          })
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    sql = new Client({ connectionString: DATABASE_URL });
    await sql.connect();
    await sql.query(`CREATE SCHEMA "${schema}"`);
    await sql.query(`SET search_path TO "${schema}"`);
    for (const dir of readdirSync(MIGRATIONS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort())
      await sql.query(readFileSync(path.join(MIGRATIONS, dir, "migration.sql"), "utf8"));
    // The raw queries of the contacts list have to find this schema too.
    const url = new URL(DATABASE_URL!);
    url.searchParams.set("options", `-c search_path=${schema}`);
    state.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }, { schema }) });
    await state.db.user.create({ data: { id: "u1", email: "prueba@ejemplo.test" } });
    await state.db.workspace.create({ data: { id: "w1", name: "Prueba", ownerId: "u1" } });
    await state.db.instagramAccount.create({ data: { id: "a1", workspaceId: "w1", instagramId: "ig", username: "cuentaprueba", accessToken: "x" } });
    await state.db.flow.create({ data: { id: "f1", workspaceId: "w1", instagramAccountId: "a1", name: "Empezar", keywords: ["EMPEZAR"], steps: STEPS, isActive: true } });
  }, 60_000);
  afterAll(async () => {
    delete process.env.ANTHROPIC_BASE_URL;
    server?.close();
    await state.db?.$disconnect();
    await sql?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await sql?.end();
  });
  beforeEach(async () => {
    person = `persona_${++count}`;
    answers = [];
    asked = [];
    whileThinking = null;
    state.jobs = [];
    state.redis.clear();
    for (const mock of [send.text, send.links]) mock.mockReset().mockImplementation(async () => ({ message_id: `m_${++count}` }));
    send.slack.mockReset().mockResolvedValue({ enviado: true });
    await state.db.aiUsage.deleteMany({});
    await state.db.aiSettings.deleteMany({});
    await state.db.flow.update({ where: { id: "f1" }, data: { isActive: true, steps: STEPS } });
    await state.db.aiSettings.create({
      data: { instagramAccountId: "a1", claudeRuleId: "fdrl_prueba", claudeOrganizationId: "org", about: "Enseño IA", autoSend: true, intro: "Soy el asistente con IA de @cuentaprueba." },
    });
  });

  it("waits before answering, says it is an AI once and keeps the thread", async () => {
    await write("empezar");
    expect(state.jobs[0].delay).toBeGreaterThan(40_000);
    expect(state.jobs[0].delay).toBeLessThanOrEqual(150_000);
    expect(sent()).toEqual([]);
    await due();
    expect(sent()).toEqual(["Soy el asistente con IA de @cuentaprueba. ¿Qué te gustaría hacer?"]);
    await write("montar un asistente");
    answers = [{ action: "reply", message: "¿Para ti o para una empresa?" }];
    await due();
    expect(sent()[1]).toBe("¿Para ti o para una empresa?");
    expect(asked[1].messages[0].content).toContain("montar un asistente");
    expect(asked[1].messages[0].content).toContain("¿Qué te gustaría hacer?");
    expect(asked[1].system[0].text).toContain("Enseño IA");
    expect((await run()).status).toBe("WAITING");
    expect((await state.db.aiUsage.findFirstOrThrow()).calls).toBe(2);
  });

  it("answers several messages in a row together, and a repeated one once", async () => {
    await write("empezar");
    await due();
    await write("hola", "uno");
    await write("una duda", "dos");
    expect(await write("una duda", "dos")).toBe(true);
    const all = await turns();
    expect(all).toHaveLength(2);
    expect(all[1].said).toMatchObject([{ text: "hola" }, { text: "una duda" }]);
    await due();
    expect(asked).toHaveLength(2);
    expect(sent()).toHaveLength(2);
  });

  it("takes the chosen exit, notes what it learned and tags the person", async () => {
    await write("empezar");
    answers = [{ action: "exit", exit: 1, message: "Genial, te lo paso", learned: [{ name: "Interés", value: "agentes" }], tags: ["Claude", "Rara"] }];
    await due();
    expect(sent()[0]).toContain("Genial, te lo paso");
    expect(send.links.mock.calls[0][0]).toMatchObject({ text: "Aquí lo tienes" });
    const done = await run();
    expect(done.status).toBe("DONE");
    expect(readAnswers(done.answers).map(({ saveAs, value }) => [saveAs, value])).toEqual([["Interés", "agentes"], ["Camino", "Quiere aprender"]]);
    expect(done.sends.map((row) => row.text)).toHaveLength(2);
    const contact = await state.db.flowContact.findFirstOrThrow({ where: { contactId: person } });
    expect(contact.tags).toEqual(["Claude", "Quiere aprender"]);
  });

  it("leaves it to a person, and stays quiet when told to", async () => {
    await write("empezar");
    answers = [{ action: "silence" }];
    await due();
    expect(sent()).toEqual([]);
    expect((await run()).status).toBe("WAITING");
    await write("quiero hablar con alguien");
    answers = [{ action: "person", message: "Te contestan ellos" }];
    await due();
    expect(sent()).toHaveLength(1);
    const over = await run();
    expect(over).toMatchObject({ status: "HUMAN", alertedAt: null });
    expect(await write("¿hola?")).toBe(false);
    expect(await turns()).toHaveLength(2);
  });

  it("asks for approval first, and only sends what was approved, once", async () => {
    await tune({ autoSend: false });
    await write("empezar");
    await due();
    expect(sent()).toEqual([]);
    expect(send.slack.mock.calls[0][0]).toContain("@cuentaprueba: la IA tiene una respuesta");
    expect(send.slack.mock.calls[0][0]).not.toContain("gustaría");
    const [turn] = await turns();
    expect(turn.status).toBe("REVIEW");
    await state.db.aiTurn.update({ where: { id: turn.id }, data: { status: "APPROVED", reply: "Cambiado por mí" } });
    await Promise.all([1, 2, 3].map(() => handleAiTurn({ turnId: turn.id, lastAttempt: false })));
    expect(sent()).toEqual(["Cambiado por mí"]);
    expect((await turns())[0].status).toBe("SENT");
  });

  it("holds back a made-up price even when it answers alone", async () => {
    await write("empezar");
    answers = [{ action: "reply", message: "Son 99 euros" }];
    await due();
    expect(sent()).toEqual([]);
    const [turn] = await turns();
    expect(turn.status).toBe("REVIEW");
    expect(turn.warning).toContain("99");
    expect(send.slack).toHaveBeenCalledOnce();
  });

  it("forgets an answer when they write again meanwhile", async () => {
    await write("empezar");
    whileThinking = async () => {
      whileThinking = null;
      await write("espera, otra cosa");
    };
    await due();
    expect(sent()).toEqual([]);
    expect((await turns()).map((turn) => turn.status)).toEqual(["REPLACED", "WAITING"]);
    await due();
    expect(sent()).toHaveLength(1);
    expect(asked[1].messages[0].content).toContain("espera, otra cosa");
  });

  it.each([
    ["the messages of the box", { maxMessages: 1 }, {}],
    ["the messages per person", {}, { maxPerPersonDay: 1 }],
    ["the budget of the day", {}, { dailyBudgetCents: 0 }],
    ["the connection", {}, { claudeRuleId: null }],
  ])("goes to a person when it runs out of %s", async (_name, boxPart, settings) => {
    await state.db.flow.update({ where: { id: "f1" }, data: { steps: [{ ...STEPS[0], ...boxPart }, STEPS[1], STEPS[2]] } });
    await write("empezar");
    if (Object.keys(settings)[0] !== "dailyBudgetCents" && Object.keys(settings)[0] !== "claudeRuleId") {
      await due();
      await write("otra cosa");
    }
    await tune(settings);
    const before = asked.length;
    await due();
    expect(asked).toHaveLength(before);
    expect(sent().at(-1)).toBe("Te leo");
    const over = await run();
    expect(over.status).toBe("HUMAN");
    expect(readAnswers(over.answers).at(-1)?.saveAs).toBe("Motivo");
  });

  it("tries again when Claude fails, and gives up on the last try or a refusal", async () => {
    await write("empezar");
    answers = Array.from({ length: 6 }, () => ({ status: 500 }));
    await expect(due()).rejects.toThrow();
    expect((await turns())[0].status).toBe("WAITING");
    await due(true);
    expect((await run()).status).toBe("HUMAN");

    person = `persona_${++count}`;
    answers = [{ stop: "refusal" }];
    await write("empezar");
    await due();
    expect((await run()).status).toBe("HUMAN");
  }, 30_000);

  it("carries on after a failed send without repeating what went out", async () => {
    await write("empezar");
    answers = [{ action: "exit", exit: 1, message: "Va" }];
    send.links.mockRejectedValueOnce(new RateLimitError("espera"));
    await expect(due()).rejects.toThrow();
    expect(await run()).toMatchObject({ status: "ACTIVE" });
    await due(true);
    expect(sent()).toHaveLength(1);
    expect(send.links).toHaveBeenCalledTimes(2);
    expect((await run()).status).toBe("DONE");
  });

  it("does nothing once someone answers by hand, stops it or it is switched off", async () => {
    await write("empezar");
    await pauseAfterHumanReplies([{ instagramAccountId: "ig", contactId: person, text: "Hola, soy yo" }], new Map([["ig", { id: "a1" }]]));
    expect((await turns())[0].status).toBe("DISCARDED");

    person = `persona_${++count}`;
    await write("empezar");
    await write("baja");
    await due();
    person = `persona_${++count}`;
    await write("empezar");
    await state.db.flow.update({ where: { id: "f1" }, data: { isActive: false } });
    await due();
    expect(sent()).toEqual([]);
    expect(asked).toHaveLength(0);
  });

  it("picks up again what a stopped worker left", async () => {
    await write("empezar");
    const [turn] = await turns();
    await sql.query(`UPDATE "AiTurn" SET status = 'THINKING', "dueAt" = now() - interval '1 hour', "updatedAt" = now() - interval '1 hour' WHERE id = $1`, [turn.id]);
    state.jobs = [];
    await sweepAiTurns();
    expect(state.jobs).toMatchObject([{ turnId: turn.id }]);
    await due();
    expect(sent()).toHaveLength(1);
  });

  it("puts each person's story together, tags them and finds them", async () => {
    const campaign = (id: string, name: string) =>
      state.db.automation.create({ data: { id, workspaceId: "w1", instagramAccountId: "a1", name, keywords: ["X"], dmMessage: "hola" } });
    await campaign("c1", "Guía DUO");
    await campaign("c2", "Guía Nod");
    const log = (automationId: string, commentId: string, commenterId: string, status: "SENT" | "SKIPPED_DEDUP" | "SKIPPED_NO_MATCH" = "SENT") =>
      state.db.dmLog.create({ data: { workspaceId: "w1", automationId, instagramAccountId: "a1", commenterId, commenterName: "marta", commentText: "DUO", commentId, status } });
    await log("c1", "1", person);
    await log("c1", "2", person, "SKIPPED_DEDUP");
    await log("c2", "3", person);
    await log("c2", "4", "nadie", "SKIPPED_NO_MATCH");
    await state.db.trackedLink.create({ data: { id: "l1", workspaceId: "w1", automationId: "c1", slug: "s1", label: "Abrir guía", destinationUrl: "https://ejemplo.test" } });
    await state.db.linkClick.create({ data: { workspaceId: "w1", automationId: "c1", instagramAccountId: "a1", trackedLinkId: "l1", recipientHash: recipientTokens(person)[0] } });

    const everyone = await listContacts("w1");
    expect(everyone.some((contact) => contact.id === "nadie")).toBe(false);
    const [found] = filterContacts(everyone, contactFiltersSchema.parse({ min: 2, opened: "yes" }));
    expect(found).toMatchObject({ id: person, name: "marta", asked: 3, clicks: 1 });
    expect(found.resources).toHaveLength(2);

    await tagPeople([{ accountId: "a1", id: person }], "Tiene empresa", true);
    await tagPeople([{ accountId: "a1", id: person }], "Tiene empresa", true);
    await savePerson("a1", person, { note: "Llamar" });
    const [again] = await listContacts("w1", { accountId: "a1", personId: person });
    expect(again).toMatchObject({ tags: ["Tiene empresa"], note: "Llamar", asked: 3, clicks: 1 });
    expect(await knownTags("a1")).toContain("Tiene empresa");
    await tagPeople([{ accountId: "a1", id: person }], "Tiene empresa", false);
    expect((await listContacts("w1", { accountId: "a1", personId: person }))[0].tags).toEqual([]);
    expect((await readHistory("a1", person)).map((moment) => moment.kind).sort()).toEqual(["asked", "asked", "asked", "opened"]);
    expect(await listContacts("otro")).toEqual([]);
  });

  describe("someone says a resource never arrived", () => {
    const complain = (text: string, inputId = `mid_${++count}`) =>
      openResend({ instagramAccountId: "ig", accountConnectionId: "a1", contactId: person, inputId, text });
    const rows = () => state.db.resend.findMany({ where: { contactId: person }, orderBy: { createdAt: "asc" } });
    async function settle() {
      const last = (await rows()).at(-1)!;
      if (last.status === "WAITING") await state.db.resend.update({ where: { id: last.id }, data: { dueAt: new Date() } });
      return settleResend(last.id);
    }
    const campaign = (id: string, name: string, keywords: string[], dmMessage = name) =>
      state.db.automation.create({
        data: { id, name, keywords, dmMessage, workspaceId: "w1", instagramAccountId: "a1", postUrl: "", postId: id, isActive: true },
      });
    beforeEach(async () => {
      await state.db.automation.deleteMany({});
      await campaign("duo1", "Los 7 dúos · trial H2", ["DUO", "Dúo"], "Toda tuya");
      await campaign("duo2", "Los 7 dúos", ["DUO", "Dúo"], "Toda tuya");
      await campaign("excel", "Claude con Excel", ["CLAUDE"]);
      await tune({ resend: true });
    });
    afterAll(() => state.db.automation.deleteMany({}));

    it("does nothing while it is switched off, nor with other messages", async () => {
      expect(await complain("hola que tal, quedamos mañana?")).toBe(false);
      await tune({ resend: false });
      expect(await complain("comenté DUO y no me llega nada")).toBe(false);
      expect(await rows()).toEqual([]);
    });

    it("waits, sends the campaign the AI chose and says the same on a retry", async () => {
      expect(await complain("comenté DUO y no me llega nada", "uno")).toBe(true);
      expect(await complain("comenté DUO y no me llega nada", "uno")).toBe(true);
      expect(state.jobs[0]).toMatchObject({ resendId: (await rows())[0].id });
      expect(state.jobs[0].delay).toBeGreaterThan(40_000);
      expect(await rows()).toHaveLength(1);
      answers = [{ action: "send", resource: 2 } as Answer];
      expect(await settle()).toEqual({ kind: "send", automationId: "duo2" });
      expect(await settle()).toEqual({ kind: "send", automationId: "duo2" });
      expect(asked).toHaveLength(1);
      expect(asked[0].messages[0].content).toContain("comenté DUO");
      // Both variants of the reel are one resource.
      expect(asked[0].messages[0].content.match(/7 dúos/g)).toHaveLength(1);
      expect(sent()).toEqual([]);
    });

    it("picks the variant of the reel where they commented", async () => {
      await state.db.dmLog.create({
        data: { workspaceId: "w1", automationId: "duo1", instagramAccountId: "a1", commenterId: person, commentText: "duo", commentId: `c_${person}`, status: "SENT" },
      });
      await tune({ claudeRuleId: null });
      await complain("no me ha llegado");
      expect(await settle()).toEqual({ kind: "send", automationId: "duo1" });
      expect(asked).toEqual([]);
    });

    it("asks once and then uses the answer, without the word sounding like a complaint", async () => {
      await complain("comenté en un video y nada");
      answers = [{ action: "ask", resource: 0 } as Answer];
      expect(await settle()).toBeNull();
      expect(sent()).toEqual([expect.stringContaining("Que palabra pusiste")]);
      expect(await complain("duo")).toBe(true);
      answers = [{ action: "send", resource: 2 } as Answer];
      expect(await settle()).toMatchObject({ kind: "send" });
      expect(sent()).toHaveLength(1);
    });

    it("asks about the video, not the word, when several reels share the word they said", async () => {
      await campaign("excel2", "Claude Code en 20 minutos", ["CLAUDE"], "Otro mensaje");
      await complain("puse claude y no me llega");
      answers = [{ action: "ask", resource: 0 } as Answer];
      await settle();
      expect(sent()).toEqual([expect.stringContaining("De que iba el video")]);
      expect(sent()[0]).not.toContain("palabra");
      await state.db.automation.delete({ where: { id: "excel2" } });
    });

    it("tells a person when asking did not help, and never asks twice", async () => {
      await complain("comenté en un video y nada");
      answers = [{ action: "ask", resource: 0 } as Answer, { action: "ask", resource: 0 } as Answer];
      await settle();
      await complain("pues el del otro día");
      expect(await settle()).toBeNull();
      expect(sent()).toHaveLength(1);
      expect(send.slack).toHaveBeenCalledTimes(1);
      expect(send.slack.mock.calls[0][0]).toContain("@laura");
      expect((await rows())[0]).toMatchObject({ status: "PERSON", contactName: "laura" });
      // Already told: neither a second notice nor an answer.
      expect(await complain("sigue sin llegar")).toBe(true);
      expect(await rows()).toHaveLength(1);
    });

    it("does not send the same one a third time", async () => {
      answers = [{ action: "send", resource: 2 } as Answer, { action: "send", resource: 2 } as Answer];
      await complain("no me llega lo de DUO");
      await settle();
      await complain("sigue sin llegarme, no me llega");
      expect(await settle()).toBeNull();
      expect(send.slack.mock.calls[0][0]).toContain("sigue sin llegarle");
    });

    it("has a limit per person and day, and never asks again in a new go", async () => {
      await tune({ maxPerPersonDay: 1 });
      await complain("comenté en un video y nada");
      answers = [{ action: "ask", resource: 0 } as Answer, { action: "other", resource: 0 } as Answer];
      await settle();
      await complain("da igual");
      await settle();
      expect((await rows())[0].status).toBe("CLOSED");
      await complain("comenté en un video y nada");
      await settle();
      expect(asked).toHaveLength(2);
      expect(sent()).toEqual([expect.stringContaining("Que palabra pusiste")]);
      expect((await rows())[1].status).toBe("PERSON");
    });

    it("stops reading after a pile of messages", async () => {
      for (let n = 0; n < 14; n += 1) expect(await complain("no me llega")).toBe(true);
      expect((await rows())[0].said).toHaveLength(10);
    });

    it("leaves payments to a person without asking the AI", async () => {
      await complain("he pagado y no me llega nada");
      expect(await settle()).toBeNull();
      expect(asked).toEqual([]);
      expect(send.slack).toHaveBeenCalledTimes(1);
    });

    it("lets go of what was about something else", async () => {
      await complain("no me llega el paquete", "otra");
      answers = [{ action: "other", resource: 0 } as Answer];
      expect(await settle()).toMatchObject({ kind: "pass", text: "no me llega el paquete" });
      expect(sent()).toEqual([]);
      expect(send.slack).not.toHaveBeenCalled();
    });

    it("works without the AI, and when the AI fails", async () => {
      await complain("puse duo y no me llega");
      answers = Array.from({ length: 5 }, () => ({ status: 400 }));
      expect(await settle()).toEqual({ kind: "send", automationId: "duo2" });
    });

    it("stops when someone answers by hand first", async () => {
      await complain("no me llega lo de DUO");
      await state.db.flow.update({ where: { id: "f1" }, data: { isActive: false } });
      await pauseAfterHumanReplies([{ instagramAccountId: "ig", contactId: person, text: "te lo paso yo" }], new Map([["ig", { id: "a1" }]]));
      expect(await settle()).toBeNull();
      expect(asked).toEqual([]);
      expect(await complain("no me llega")).toBe(false);
    });

    it("leaves the starting word and the conversation alone", async () => {
      await write("empezar");
      await complain("no me llega lo de DUO");
      expect(await complain("empezar")).toBe(false);
      expect(await complain("y cuando es la clase?")).toBe(false);
      expect(await rows()).toHaveLength(1);
    });

    it("reads together what comes while it waits, and finds lost jobs", async () => {
      await complain("no me llega nada");
      await complain("puse DUO");
      expect((await rows())[0].said).toMatchObject([{ text: "no me llega nada" }, { text: "puse DUO" }]);
      await state.db.resend.updateMany({ where: { contactId: person }, data: { dueAt: new Date(Date.now() - 120_000) } });
      state.jobs = [];
      await sweepResends();
      expect(state.jobs.map((job) => job.resendId)).toContain((await rows())[0].id);
    });
  });

  describe("someone sends an audio", () => {
    const say = async (text: string | null | Error, { messageId = `voz_${++count}`, lastAttempt = false, receivedAt = Date.now() } = {}) => {
      voice.download.mockResolvedValue(new Blob());
      if (text instanceof Error) voice.transcribe.mockRejectedValueOnce(text);
      else voice.transcribe.mockResolvedValueOnce(text);
      await listen(
        { accountConnectionId: "a1", instagramAccountId: "ig", senderId: person, messageId, audioUrl: "https://lookaside.fbsbx.com/a", receivedAt },
        lastAttempt
      );
      return messageId;
    };
    const queued = () => state.jobs as unknown as Array<{ messageText?: string; messageId?: string }>;
    const notes = () => state.db.voiceNote.findMany({ where: { contactId: person }, orderBy: { createdAt: "asc" } });
    beforeEach(() => {
      voice.download.mockReset();
      voice.transcribe.mockReset();
    });

    it("goes on as a message, and the AI knows it was spoken", async () => {
      await write("empezar");
      await due();
      state.jobs = [];
      const id = await say("quiero montar un asistente con Cloud");
      expect(voice.transcribe.mock.calls[0][1]).toContain("EMPEZAR");
      expect(queued()).toMatchObject([{ messageId: id, messageText: "quiero montar un asistente con Cloud" }]);
      await write(queued()[0].messageText!, id);
      await due();
      expect(asked[1].messages[0].content).toContain("🎤 Audio: quiero montar un asistente con Cloud");
      const said = (await readHistory("a1", person)).filter((moment) => moment.kind === "said");
      expect(said.map((moment) => moment.text)).toEqual(["🎤 Audio: quiero montar un asistente con Cloud"]);
    });

    it("listens once, however many times the job runs", async () => {
      const id = await say("hola");
      await say("otra cosa", { messageId: id });
      expect(voice.transcribe).toHaveBeenCalledOnce();
      expect(queued().map((job) => job.messageText)).toEqual(["hola", "hola"]);
    });

    it("leaves the conversation to a person when it cannot be understood", async () => {
      await write("empezar");
      await due();
      await write("mira te cuento");
      state.jobs = [];
      await say(null);
      expect(state.jobs).toEqual([]);
      expect((await run()).status).toBe("HUMAN");
      expect(readAnswers((await run()).answers)).toMatchObject([{ saveAs: "Motivo", value: "Ha mandado un audio que no se entiende" }]);
      expect((await turns()).at(-1)!.status).toBe("DISCARDED");
      await due();
      expect(sent()).toHaveLength(1);
      expect((await readHistory("a1", person)).map((moment) => moment.text)).toContain("🎤 Audio que no se entiende");
      // Someone answers by hand from here on: the next one is theirs to hear.
      await say("hola?");
      expect(await notes()).toHaveLength(1);
    });

    it("stays quiet when nobody was waiting, but keeps it in their record", async () => {
      await say(null);
      expect(state.jobs).toEqual([]);
      expect(await state.db.flowRun.count({ where: { contactId: person } })).toBe(0);
      expect(await notes()).toMatchObject([{ text: null }]);
    });

    it("does not disturb a conversation that went on while it was being listened to", async () => {
      const receivedAt = Date.now() - 30_000;
      await write("empezar");
      await due();
      await say(null, { receivedAt });
      expect((await run()).status).toBe("WAITING");
      // The word in that same audio has been answered already.
      expect(
        await handleFlowMessage({ instagramAccountId: "ig", accountConnectionId: "a1", contactId: person, inputId: "voz_tarde", lastAttempt: false, text: "empezar", receivedAt: new Date(receivedAt) })
      ).toBe(true);
      expect(await state.db.flowRun.count({ where: { contactId: person } })).toBe(1);
    });

    it("leaves to a person whoever sends too many in a conversation", async () => {
      await write("empezar");
      await due();
      await state.db.voiceNote.createMany({
        data: Array.from({ length: 10 }, (_, index) => ({ id: `${person}_${index}`, instagramAccountId: "a1", contactId: person, text: "bla" })),
      });
      await say("una más", { receivedAt: Date.now() + 1000 });
      expect(voice.download).not.toHaveBeenCalled();
      expect((await run()).status).toBe("HUMAN");
    });

    it("tries again when the service is down, and gives up at the end", async () => {
      await write("empezar");
      await due();
      const down = new Error("fetch failed");
      await expect(say(down)).rejects.toThrow("fetch failed");
      expect(await notes()).toEqual([]);
      expect((await run()).status).toBe("WAITING");
      vi.spyOn(console, "error").mockImplementationOnce(() => {});
      await say(down, { lastAttempt: true });
      expect((await run()).status).toBe("HUMAN");
    });

    it("does not listen when nothing would answer, nor to someone who never stops", async () => {
      // Sent together three hours ago, and only now is their turn.
      const receivedAt = Date.now() - 3 * 60 * 60_000;
      await state.db.voiceNote.createMany({
        data: Array.from({ length: 10 }, (_, index) => ({ id: `${person}_${index}`, instagramAccountId: "a1", contactId: person, text: "bla", createdAt: new Date(receivedAt) })),
      });
      await say("una más", { receivedAt });
      person = `persona_${++count}`;
      await state.db.flow.update({ where: { id: "f1" }, data: { isActive: false } });
      await state.db.automation.deleteMany({});
      await say("hola");
      expect(voice.download).not.toHaveBeenCalled();
    });

    it("tells someone when the answer to «which one was it» cannot be understood", async () => {
      await tune({ resend: true });
      await state.db.resend.create({ data: { instagramAccountId: "a1", contactId: person, status: "ASKED", asked: true, dueAt: new Date() } });
      await say(null, { receivedAt: Date.now() - 60_000 });
      expect(await state.db.resend.findFirst({ where: { contactId: person } })).toMatchObject({ status: "ASKED" });
      await say(null, { receivedAt: Date.now() + 1000 });
      expect(await state.db.resend.findFirst({ where: { contactId: person } })).toMatchObject({ status: "PERSON", reason: expect.stringContaining("audio que no se entiende") });
      expect(send.slack).toHaveBeenCalledOnce();
    });
  });
});
