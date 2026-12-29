/**
 * Conversation flows on a real Postgres: the locks, the unique names of each
 * send and the retries are the database's work, so a mock would prove nothing.
 * Skipped without TEST_DATABASE_URL. Uses its own throwaway schema.
 */
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../app/generated/prisma/client";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const MIGRATIONS = path.join(__dirname, "..", "prisma", "migrations");
const schema = `flows_${randomBytes(4).toString("hex")}`;

const state = vi.hoisted(() => ({
  db: undefined as unknown as import("../app/generated/prisma/client").PrismaClient,
  redis: new Map<string, string>(),
}));
const send = vi.hoisted(() => ({ text: vi.fn(), links: vi.fn(), replies: vi.fn(), follows: vi.fn() }));

vi.mock("@/lib/db/client", () => ({ get prisma() { return state.db; } }));
vi.mock("@/lib/queue/client", () => ({
  getRedisConnection: () => ({
    set: async (key: string, value: string) => state.redis.set(key, value),
    exists: async (key: string) => (state.redis.has(key) ? 1 : 0),
  }),
}));
vi.mock("@/lib/instagram/provider", () => ({
  createInstagramContext: async () => ({ provider: "META", instagramId: "ig" }),
  hasInstagramCredentials: () => true,
  getUserFollowStatus: send.follows,
  resolveRecipientName: async () => "laura",
  sendDirectMessage: send.text,
  sendDirectMessageWithLinkButton: send.links,
  sendDirectMessageWithReplyButtons: send.replies,
}));

import { pauseAfterHumanReplies } from "../lib/flows/human-reply";
import { handleFlowMessage, handleFlowTap, readAnswers, sweepFlows } from "../lib/flows/run";
import { RateLimitError } from "../lib/meta/client";

const STEPS = [
  { id: "q", type: "question", text: "¿Qué buscas, {username}?", saveAs: "Busca", options: [{ title: "Aprender", next: "m" }, { title: "Empresa", next: "h" }], next: "h" },
  { id: "m", type: "message", text: "Toma", links: [{ title: "Ver", url: "https://ejemplo.test" }], next: "f" },
  { id: "f", type: "message", text: "Suerte", links: [], next: null },
  { id: "h", type: "handoff", text: "Te leo" },
];

let person = "";
let count = 0;
const write = (text: string, extra: { inputId?: string; lastAttempt?: boolean; receivedAt?: Date } = {}) =>
  handleFlowMessage({ instagramAccountId: "ig", accountConnectionId: "a1", contactId: person, inputId: extra.inputId ?? `mid_${++count}`, lastAttempt: extra.lastAttempt ?? false, text, receivedAt: extra.receivedAt ?? new Date() });
const tap = (payload: string, inputId = `tap_${++count}`, contactId = person) =>
  handleFlowTap({ instagramAccountId: "ig", accountConnectionId: "a1", contactId, inputId, lastAttempt: false, payload });
const runs = () => state.db.flowRun.findMany({ where: { contactId: person }, orderBy: { createdAt: "asc" } });
const contact = () => state.db.flowContact.findUniqueOrThrow({ where: { instagramAccountId_contactId: { instagramAccountId: "a1", contactId: person } } });
const button = (index: number, call = 0): string => send.replies.mock.calls[call][0].buttons[index].payload;
const total = () => send.text.mock.calls.length + send.links.mock.calls.length + send.replies.mock.calls.length;
const humanSays = (text: string) =>
  pauseAfterHumanReplies([{ instagramAccountId: "ig", contactId: person, text }], new Map([["ig", { id: "a1" }]]));

describe.skipIf(!DATABASE_URL)("conversation flows on a real Postgres", () => {
  let sql: Client;
  beforeAll(async () => {
    sql = new Client({ connectionString: DATABASE_URL });
    await sql.connect();
    await sql.query(`CREATE SCHEMA "${schema}"`);
    await sql.query(`SET search_path TO "${schema}"`);
    for (const dir of readdirSync(MIGRATIONS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort())
      await sql.query(readFileSync(path.join(MIGRATIONS, dir, "migration.sql"), "utf8"));
    state.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }, { schema }) });
    await state.db.user.create({ data: { id: "u1", email: "prueba@ejemplo.test" } });
    await state.db.workspace.create({ data: { id: "w1", name: "Prueba", ownerId: "u1" } });
    await state.db.instagramAccount.create({ data: { id: "a1", workspaceId: "w1", instagramId: "ig", username: "cuentaprueba", accessToken: "x" } });
    await state.db.flow.create({ data: { id: "f1", workspaceId: "w1", instagramAccountId: "a1", name: "Empezar", keywords: ["EMPEZAR"], steps: STEPS, isActive: true } });
  }, 60_000);
  afterAll(async () => {
    await state.db?.$disconnect();
    await sql?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await sql?.end();
  });
  beforeEach(async () => {
    person = `persona_${++count}`;
    state.redis.clear();
    for (const mock of [send.text, send.links, send.replies]) mock.mockReset().mockImplementation(async () => ({ message_id: `m_${++count}` }));
    send.follows.mockReset().mockResolvedValue(false);
    await state.db.flow.update({ where: { id: "f1" }, data: { isActive: true } });
    await state.db.flow.deleteMany({ where: { id: { not: "f1" } } });
    await state.db.automation.deleteMany({});
  });

  it("opens with the word, follows the button and ends", async () => {
    expect(await write("empezar!")).toBe(true);
    expect(send.replies).toHaveBeenCalledOnce();
    expect(send.replies.mock.calls[0][0]).toMatchObject({ userId: person, text: "¿Qué buscas, laura?" });
    expect((await runs())[0].status).toBe("WAITING");
    await tap(button(0));
    expect(send.links.mock.calls[0][0]).toMatchObject({ text: "Toma", buttons: [{ title: "Ver", url: "https://ejemplo.test" }] });
    expect(send.text.mock.calls[0][0].message).toBe("Suerte");
    const [run] = await runs();
    expect(run.status).toBe("DONE");
    expect(readAnswers(run.answers)).toMatchObject([{ saveAs: "Busca", value: "Aprender", option: 0 }]);
  });

  it("leaves everything to the campaigns when off or when the word is absent", async () => {
    expect(await write("hola")).toBe(false);
    await state.db.flow.update({ where: { id: "f1" }, data: { isActive: false } });
    expect(await write("empezar")).toBe(false);
    expect(total()).toBe(0);
    expect(await tap("reveal:cm1:open")).toBe(false);
    expect(await tap("flow:nada:q:0")).toBe(true);
  });

  it("hands over on free text and goes quiet", async () => {
    await write("empezar");
    await write("tengo una tienda y quiero ideas");
    expect(send.text.mock.calls[0][0].message).toBe("Te leo");
    const [run] = await runs();
    expect(run).toMatchObject({ status: "HUMAN", alertedAt: null });
    expect(run.handedOffAt).not.toBeNull();
    expect(readAnswers(run.answers)[0]).toMatchObject({ value: "tengo una tienda y quiero ideas", option: null });
    expect(await write("quiero empezar ya")).toBe(false);
    expect(total()).toBe(2);
  });

  it("starts once when the same message, or two at once, arrive together", async () => {
    await Promise.all(["x1", "x1", "x2", "x3"].map((id) => write("EMPEZAR", { inputId: `${person}${id}` })));
    expect(await runs()).toHaveLength(1);
    expect(total()).toBe(1);
  });

  it("answers a doubled tap once, and another button of the same question again", async () => {
    await write("empezar");
    await Promise.all([tap(button(0)), tap(button(0)), tap(button(0), "misma"), tap(button(0), "misma")]);
    expect(send.links).toHaveBeenCalledOnce();
    await tap(button(1));
    expect(send.text.mock.calls.map((call) => call[0].message)).toEqual(["Suerte", "Te leo"]);
    expect((await runs())[0].status).toBe("HUMAN");
  });

  it("ignores someone else's button", async () => {
    await write("empezar");
    expect(await tap(button(0), "ajeno", "otra_persona")).toBe(true);
    expect(send.links).not.toHaveBeenCalled();
  });

  it("retries a refused step without repeating the ones that went out", async () => {
    await write("empezar");
    send.text.mockRejectedValueOnce(new RateLimitError("espera"));
    await expect(tap(button(0), "toque")).rejects.toThrow("espera");
    expect((await runs())[0].status).toBe("ACTIVE");
    await tap(button(0), "toque");
    expect(send.links).toHaveBeenCalledOnce();
    expect(send.text).toHaveBeenCalledTimes(2);
    expect((await runs())[0].status).toBe("DONE");
  });

  it("never repeats a message whose outcome is unknown", async () => {
    send.replies.mockRejectedValueOnce(new Error("socket hang up"));
    await write("empezar", { inputId: `${person}dudoso` });
    await write("empezar", { inputId: `${person}dudoso` });
    expect(total()).toBe(1);
    const [run] = await runs();
    expect(run.status).toBe("WAITING");
    expect(await state.db.flowSend.findFirst({ where: { runId: run.id } })).toMatchObject({ status: "UNCONFIRMED" });
  });

  it("does not resend after the worker died in the middle of a send", async () => {
    await write("empezar", { inputId: `${person}caida` });
    const [run] = await runs();
    await state.db.flowRun.update({ where: { id: run.id }, data: { status: "ACTIVE" } });
    await state.db.flowSend.updateMany({ where: { runId: run.id }, data: { status: "PENDING" } });
    await write("empezar", { inputId: `${person}caida` });
    expect(total()).toBe(1);
    expect((await runs())[0].status).toBe("WAITING");
  });

  it("records the failure on the last attempt", async () => {
    send.replies.mockRejectedValue(new RateLimitError("tope"));
    await expect(write("empezar", { lastAttempt: true })).rejects.toThrow("tope");
    expect((await runs())[0]).toMatchObject({ status: "FAILED", errorMessage: expect.stringContaining("tope") });
  });

  it("goes quiet when a person answers by hand, until the word is written alone", async () => {
    await write("empezar");
    await humanSays("Buenas Laura, soy yo");
    expect(await write("genial, cuéntame")).toBe(false);
    expect(total()).toBe(1);
    expect((await contact()).pausedUntil).not.toBeNull();
    await state.db.flowRun.updateMany({ where: { contactId: person }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
    expect(await write("empezar")).toBe(true);
    expect(total()).toBe(2);
    expect((await contact()).pausedUntil).toBeNull();
  });

  it("stops on request", async () => {
    await write("empezar");
    expect(await write("baja")).toBe(true);
    expect(await write("ya no quiero empezar nada")).toBe(false);
    expect(total()).toBe(1);
  });

  it("lets the person answering by hand finish, even if the reply matches a button", async () => {
    await write("empezar");
    await humanSays("¿Prefieres aprender o es para tu empresa?");
    expect(await write("aprender")).toBe(false);
    expect(total()).toBe(1);
  });

  it.each([
    ["someone answers by hand", () => humanSays("Ya te contesto yo"), 0],
    ["the person asks to stop", () => write("baja"), 0],
    ["the flow is switched off", () => state.db.flow.update({ where: { id: "f1" }, data: { isActive: false } }), 0],
    ["nothing happens", async () => {}, 1],
  ])("before a retry looks again: %s", async (_, meanwhile, sentLater) => {
    // Another flow stays on, so the retry still reaches the engine.
    await state.db.flow.create({ data: { workspaceId: "w1", instagramAccountId: "a1", name: "Otra", keywords: ["OTRA"], steps: STEPS, isActive: true } });
    await write("empezar");
    send.text.mockRejectedValueOnce(new RateLimitError("espera"));
    await expect(tap(button(0), `${person}toque`)).rejects.toThrow("espera");
    await meanwhile();
    await tap(button(0), `${person}toque`);
    expect(send.text).toHaveBeenCalledTimes(1 + sentLater);
    expect((await runs())[0].status).not.toBe("ACTIVE");
  });

  it("remembers a request to stop outside a conversation, and the word undoes it", async () => {
    expect(await write("Baja")).toBe(false);
    expect((await contact()).optedOutAt).not.toBeNull();
    expect(await write("me gustaría empezar")).toBe(false);
    expect(await write("empezar")).toBe(true);
    expect((await contact()).optedOutAt).toBeNull();
    await write("baja");
    expect(await write("empezar")).toBe(true);
    expect(total()).toBe(2);
  });

  it("does not take a message written before the question as its answer", async () => {
    const receivedAt = new Date(Date.now() - 60_000);
    await write("empezar");
    expect(await write("hola, la guía", { receivedAt })).toBe(false);
    expect((await runs())[0].status).toBe("WAITING");
    expect(total()).toBe(1);
  });

  it("frees a conversation whose worker died, and reports the lost message", async () => {
    await write("empezar");
    const [run] = await runs();
    await state.db.flowRun.update({ where: { id: run.id }, data: { status: "ACTIVE" } });
    await state.db.flowSend.updateMany({ where: { runId: run.id }, data: { status: "PENDING" } });
    await sweepFlows();
    expect((await runs())[0].status).toBe("ACTIVE");
    for (const [table, column] of [["FlowRun", "id"], ["FlowSend", "runId"]])
      await sql.query(`UPDATE "${table}" SET "updatedAt" = now() at time zone 'utc' - interval '2 hours' WHERE "${column}" = $1`, [run.id]);
    await sweepFlows();
    expect((await runs())[0].status).toBe("FAILED");
    expect(await state.db.flowSend.findFirst({ where: { runId: run.id } })).toMatchObject({ status: "UNCONFIRMED" });
    expect(await write("hola")).toBe(false);
  });

  it("sends once to someone who repeats the word of a flow without questions", async () => {
    await state.db.flow.create({ data: { workspaceId: "w1", instagramAccountId: "a1", name: "Corto", keywords: ["CORTO"], steps: [STEPS[2]], isActive: true } });
    expect(await write("corto")).toBe(true);
    expect(await write("corto")).toBe(true);
    expect(total()).toBe(1);
  });

  it("does not skip a step when the count of messages fails", async () => {
    await state.db.workspace.update({ where: { id: "w1" }, data: { dmsSentThisPeriod: 0 } });
    await sql.query(`ALTER TABLE "Workspace" ADD CONSTRAINT prueba CHECK ("dmsSentThisPeriod" < 2)`);
    try {
      await expect(write("empezar", { inputId: `${person}cuenta` })).resolves.toBe(true);
      await expect(tap(button(0), `${person}cuenta2`)).rejects.toThrow();
      expect(send.links).not.toHaveBeenCalled();
    } finally {
      await sql.query(`ALTER TABLE "Workspace" DROP CONSTRAINT prueba`);
    }
    await tap(button(0), `${person}cuenta2`);
    expect(send.links).toHaveBeenCalledOnce();
  });

  it("lets a campaign's own word through in the middle of a question", async () => {
    await state.db.automation.create({ data: { workspaceId: "w1", instagramAccountId: "a1", name: "Guía", keywords: ["GUÍA"], dmMessage: "x", dmTriggerEnabled: true, matchAnyPost: true } });
    await write("empezar");
    expect(await write("guia")).toBe(false);
    expect((await runs())[0].status).toBe("WAITING");
  });

  it("does not take a message days later as the answer, but still honours the button", async () => {
    await write("empezar");
    await sql.query(`UPDATE "FlowRun" SET "updatedAt" = now() - interval '3 days' WHERE "contactId" = $1`, [person]);
    expect(await write("hola de nuevo")).toBe(false);
    await sweepFlows();
    expect((await runs())[0].status).toBe("EXPIRED");
    await tap(button(0));
    expect((await runs())[0].status).toBe("DONE");
  });

  it("keeps the version people started with when the flow is edited", async () => {
    await write("empezar");
    await state.db.flow.update({ where: { id: "f1" }, data: { steps: [{ id: "z", type: "message", text: "Otra", links: [], next: null }] } });
    await tap(button(0));
    expect(send.links.mock.calls[0][0].text).toBe("Toma");
    await state.db.flow.update({ where: { id: "f1" }, data: { steps: STEPS } });
  });

  describe("welcoming a new follower", () => {
    const due = () => sql.query(`UPDATE "FlowContact" SET "followCheckAt" = now() at time zone 'utc' - interval '1 minute' WHERE "contactId" = $1`, [person]);
    beforeEach(async () => {
      await state.db.flowContact.deleteMany({});
      await state.db.flow.create({ data: { id: "seguir", workspaceId: "w1", instagramAccountId: "a1", name: "Bienvenida", trigger: "FOLLOW", keywords: [], steps: [{ id: "b", type: "message", text: "Bienvenida", links: [], next: null }], isActive: true } });
    });

    it("writes once to whoever starts following after making contact", async () => {
      expect(await tap("reveal:cm1:open")).toBe(false);
      expect(await contact()).toMatchObject({ follows: false });
      await due();
      expect(await sweepFlows()).toBe(0);
      expect((await contact()).followChecks).toBe(1);
      send.follows.mockResolvedValue(true);
      await due();
      expect((await Promise.all([sweepFlows(), sweepFlows()])).reduce((a, b) => a + b)).toBe(1);
      expect(send.text.mock.calls.map((call) => call[0].message)).toEqual(["Bienvenida"]);
      await write("gracias");
      await due();
      expect(await sweepFlows()).toBe(0);
    });

    it.each([
      ["asks to stop", () => write("baja"), 0],
      ["gets an answer by hand", () => humanSays("¡Hola!"), 0],
      ["starts a conversation", () => write("empezar"), 1],
    ])("holds the welcome if the person %s while Instagram is asked", async (_, meanwhile, sent) => {
      await tap("reveal:cm1:open");
      await due();
      send.follows.mockImplementationOnce(async () => {
        await meanwhile();
        return true;
      });
      expect(await sweepFlows()).toBe(0);
      expect(total()).toBe(sent);
      expect((await contact()).welcomedAt).toBeNull();
    });

    it("never writes to someone who already followed, nor with the 24 hours over", async () => {
      send.follows.mockResolvedValue(true);
      await write("hola");
      expect((await contact()).followCheckAt).toBeNull();
      person = `${person}_b`;
      send.follows.mockResolvedValue(false);
      await write("hola");
      await due();
      await state.db.flowContact.updateMany({ where: { contactId: person }, data: { lastInboundAt: new Date(Date.now() - 23.5 * 3_600_000) } });
      send.follows.mockResolvedValue(true);
      await sweepFlows();
      expect(total()).toBe(0);
      expect((await contact()).followCheckAt).toBeNull();
    });
  });
});
