/**
 * A form from the moment someone opens it to the plan on their screen.
 *
 * One per person and form: whoever comes back finds it as they left it, and
 * finishing it twice never writes two plans.
 */
import { randomBytes } from "node:crypto";
import type { LeadForm, LeadResponse, Prisma } from "@/app/generated/prisma/client";
import { connectionOf } from "@/lib/ai/claude";
import { overBudget, recordSpend, spentToday } from "@/lib/ai/settings";
import { NoAnswer } from "@/lib/ai/think";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { whatTheyTold } from "@/lib/flows/known";
import { readAnswers as readFlowAnswers, tagContact } from "@/lib/flows/run";
import { getPlanQueue } from "@/lib/queue/client";
import { avisarFormularios } from "@/lib/vigilancia/formularios";
import { answerTo, firstMissing, fits, monthlyHours, parseContent, prefill, readAnswers, told, type Answers, type FormContent } from "./definition";
import { parsePlan, writePlan, type Plan } from "./plan";
import { shareResponse } from "./share";

/** Attempts at a plan before someone has to look at it. */
const MAX_TRIES = 4;
/** A plan still being written after this lost its worker. */
const STUCK_MS = 20 * 60_000;
export const PLAN_TAG = "Tiene su plan";

const base = () => getBaseUrl().replace(/\/+$/, "");
export const formAddress = (formId: string) => `${base()}/f/${formId}`;
export const planAddress = (token: string) => `${base()}/plan/${token}`;

/** The form an address of ours leads to, if it is one. */
export function formIn(url: string): string | null {
  return url.startsWith(`${base()}/f/`) ? (/^[A-Za-z0-9]+$/.exec(url.slice(base().length + 3))?.[0] ?? null) : null;
}

const json = (value: unknown) => value as Prisma.InputJsonValue;

async function knownOf(instagramAccountId: string, contactId: string) {
  const runs = await prisma.flowRun.findMany({
    where: { instagramAccountId, contactId },
    orderBy: { createdAt: "asc" },
    select: { answers: true, contactName: true },
  });
  return { known: whatTheyTold(runs.flatMap((run) => readFlowAnswers(run.answers))), name: runs.findLast((run) => run.contactName)?.contactName ?? null };
}

/** The address of someone's own copy, made the first time. Without a person, one to try it out. */
export async function openForm(formId: string, instagramAccountId: string, contactId: string | null): Promise<string | null> {
  const form = await prisma.leadForm.findFirst({ where: { id: formId, instagramAccountId } });
  const content = parseContent(form?.content);
  if (!form || !content) return null;
  const { known, name } = contactId ? await knownOf(instagramAccountId, contactId) : { known: [], name: null };
  const fresh = { content: json(content), answers: json(prefill(content, known)) };
  if (contactId) {
    const own = { formId_contactId: { formId, contactId } };
    const found = await prisma.leadResponse.findUnique({ where: own });
    // Not begun yet: it gets whatever the form has become since.
    if (found && found.status === "OPEN" && !found.startedAt)
      await prisma.leadResponse.updateMany({ where: { id: found.id, status: "OPEN", startedAt: null }, data: { ...fresh, contactName: name } });
    if (found) return planAddress(found.token);
  }
  const token = randomBytes(24).toString("base64url");
  await prisma.leadResponse.createMany({ data: { ...fresh, token, formId, instagramAccountId, contactId, contactName: name }, skipDuplicates: true });
  // Two taps at once make one: whichever got there first.
  const kept = contactId ? await prisma.leadResponse.findUniqueOrThrow({ where: { formId_contactId: { formId, contactId } } }) : { token };
  return planAddress(kept.token);
}

export interface LeadPage {
  status: LeadResponse["status"] | "CLOSED";
  account: string;
  trial: boolean;
  /** What is needed to draw it. Who fits is nobody's business but the owner's. */
  content: Pick<FormContent, "title" | "intro" | "accept" | "marketing"> & { questions: Array<Omit<FormContent["questions"][number], "known">> };
  answers: Answers;
  /** Answered in the conversation, not here. */
  brought: string[];
  begun: boolean;
  name: string;
  plan: Plan | null;
  hours: [number, number | null] | null;
  next: { kind: "calendar"; title: string; text: string; url: string; bookedFor: string | null } | { kind: "link"; title: string; text: string; button: string; url: string } | null;
}

/** The calendar with our own reference in it, so its notice can be told whose it is. */
function calendarUrl(url: string, response: Pick<LeadResponse, "id">): string {
  const address = new URL(url);
  address.searchParams.set("metadata[ref]", response.id);
  address.searchParams.set("ref", response.id);
  return address.toString();
}

const withForm = { form: { include: { instagramAccount: { select: { username: true } } } } } as const;
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const findResponse = (token: string) => (TOKEN.test(token) ? prisma.leadResponse.findUnique({ where: { token }, include: withForm }) : null);

export async function readLead(token: string): Promise<LeadPage | null> {
  const response = await findResponse(token);
  const content = parseContent(response?.content);
  if (!response || !content) return null;
  const { form } = response;
  const trial = response.contactId === null;
  const answers = readAnswers(content, response.answers);
  const plan = response.status === "READY" ? parsePlan(response.plan) : null;
  // Where to book and where to go are taken as they are today: an old link leads nowhere.
  const now = parseContent(form.content) ?? content;
  const { calendar, otherwise } = now;
  return {
    status: response.status === "OPEN" && !form.isActive && !trial ? "CLOSED" : response.status,
    account: form.instagramAccount.username,
    trial,
    content: {
      title: content.title,
      intro: content.intro,
      accept: content.accept,
      marketing: content.marketing,
      questions: content.questions.map(({ id, type, title, help, name, placeholder, options, other, required }) => ({ id, type, title, help, name, placeholder, options, other, required })),
    },
    answers,
    brought: response.startedAt ? [] : Object.keys(answers),
    begun: response.startedAt !== null,
    name: answerTo(content, answers, "name").split(/\s+/)[0],
    plan,
    hours: plan && monthlyHours(content, answers),
    next: !plan
      ? null
      : response.fits && calendar?.url
        ? { kind: "calendar", ...calendar, url: calendarUrl(calendar.url, response), bookedFor: response.bookedFor?.toISOString() ?? null }
        : otherwise && { kind: "link", ...otherwise },
  };
}

/** The first time their plan is in front of them. */
export async function noteRead(token: string) {
  await prisma.leadResponse.updateMany({ where: { token, status: "READY", readAt: null }, data: { readAt: new Date() } });
}

export type Outcome = { ok: true } | { ok: false; error: string; question?: string; gone?: boolean };
const GONE: Outcome = { ok: false, error: "Este formulario ya no está abierto.", gone: true };

/** Kept as they go, so that closing the page loses nothing. */
export async function saveLead(token: string, raw: unknown): Promise<Outcome> {
  const response = await findResponse(token);
  const content = parseContent(response?.content);
  if (!response || !content || (response.contactId && !response.form.isActive)) return GONE;
  const saved = await prisma.leadResponse.updateMany({
    where: { id: response.id, status: "OPEN" },
    data: { answers: json(readAnswers(content, raw)), startedAt: response.startedAt ?? new Date() },
  });
  return saved.count === 1 ? { ok: true } : GONE;
}

export async function sendLead(token: string, raw: unknown, { accepted, marketing }: { accepted: boolean; marketing: boolean }): Promise<Outcome> {
  const response = await findResponse(token);
  const content = parseContent(response?.content);
  if (!response || !content) return GONE;
  // Sent twice, or from two tabs: it is already on its way.
  if (response.status !== "OPEN") return { ok: true };
  if (response.contactId && !response.form.isActive) return GONE;
  const answers = readAnswers(content, raw);
  const missing = firstMissing(content, answers);
  if (missing) return { ok: false, error: `Falta contestar «${missing.title}»`, question: missing.id };
  if (!accepted) return { ok: false, error: "Sin ese permiso no puedo guardar tus respuestas ni hacerte el plan." };
  const now = new Date();
  const sent = await prisma.leadResponse.updateMany({
    where: { id: response.id, status: "OPEN" },
    data: {
      answers: json(answers),
      status: "WRITING",
      fits: fits(content, answers),
      startedAt: response.startedAt ?? now,
      sentAt: now,
      acceptedAt: now,
      acceptedText: `${content.accept.text} ${content.accept.url}`,
      marketing: marketing && content.marketing !== "",
    },
  });
  if (sent.count === 1) await queuePlan(response.id);
  return { ok: true };
}

async function queuePlan(responseId: string) {
  try {
    await getPlanQueue().add("write", { responseId });
  } catch (error) {
    // The sweep of the worker finds it a few minutes later.
    console.warn("[Forms] Could not schedule a plan:", String(error));
  }
}

const startOfToday = () => new Date(new Date().toISOString().slice(0, 10));

/** Not a failure: it goes on tomorrow, or once the owner raises the limit. */
class NotNow extends Error {}

async function write(response: LeadResponse & { form: LeadForm & { instagramAccount: { username: string } } }, content: FormContent) {
  const { form, instagramAccountId } = response;
  const settings = await prisma.aiSettings.findUnique({ where: { instagramAccountId } });
  const connection = connectionOf(settings);
  if (!settings || !connection) throw new NotNow("La IA no está conectada con Claude");
  if (overBudget(settings, await spentToday(instagramAccountId))) throw new NotNow("Se ha llegado al gasto máximo de hoy");
  const today = await prisma.leadResponse.count({ where: { formId: form.id, readyAt: { gte: startOfToday() } } });
  if (today >= form.plansPerDay) throw new NotNow("Se ha llegado al máximo de planes de hoy");
  // Counted before asking: if the worker dies halfway it does not go on forever.
  await prisma.leadResponse.update({ where: { id: response.id }, data: { tries: { increment: 1 } } });
  // Who they are is not needed to write it, so it does not travel.
  const personal = new Set(content.questions.filter(({ type }) => type === "name" || type === "email" || type === "phone").map(({ name }) => name));
  return writePlan({
    connection,
    model: form.model,
    effort: form.effort,
    writer: { username: form.instagramAccount.username, about: settings.about, voice: settings.voice, playbook: form.playbook },
    answers: told(content, readAnswers(content, response.answers)).filter(({ name }) => !personal.has(name)),
    onCost: (cost) => recordSpend(instagramAccountId, cost),
  });
}

export async function handleLeadPlan({ responseId, lastAttempt }: { responseId: string; lastAttempt: boolean }): Promise<void> {
  const seen = await prisma.leadResponse.findUnique({ where: { id: responseId }, include: withForm });
  const content = parseContent(seen?.content);
  if (!seen || !content || seen.status !== "WRITING") return;
  // Taken by touching it: a second job for the same one finds it moved.
  const taken = await prisma.leadResponse.updateMany({ where: { id: seen.id, status: "WRITING", updatedAt: seen.updatedAt }, data: { problem: null } });
  if (taken.count === 0) return;

  let plan: Plan;
  try {
    plan = await write(seen, content);
  } catch (error) {
    const known = error instanceof NoAnswer || error instanceof NotNow;
    const problem = known ? error.message : "Ha fallado algo al escribir el plan";
    const giveUp = !(error instanceof NotNow) && seen.tries + 1 >= MAX_TRIES;
    await prisma.leadResponse.updateMany({ where: { id: seen.id, status: "WRITING" }, data: { problem, ...(giveUp ? { status: "FAILED" } : {}) } });
    if (giveUp) return avisarFormularios();
    if (error instanceof NotNow || lastAttempt) return;
    throw error;
  }
  const done = await prisma.$transaction(async (tx) => {
    const saved = await tx.leadResponse.updateMany({ where: { id: seen.id, status: "WRITING" }, data: { status: "READY", plan: json(plan), readyAt: new Date(), problem: null } });
    if (saved.count === 0 || !seen.contactId) return saved.count === 1;
    const who = { instagramAccountId: seen.instagramAccountId, contactId: seen.contactId };
    const interest = {
      aiInterest: seen.fits ? ("HIGH" as const) : ("MEDIUM" as const),
      aiInterestWhy: seen.fits ? "Ha pedido su plan de acción y encaja con lo que buscas" : "Ha pedido su plan de acción",
      aiInterestAt: new Date(),
    };
    await tx.flowContact.upsert({ where: { instagramAccountId_contactId: who }, create: { ...who, ...interest }, update: interest });
    await tagContact(tx, who.instagramAccountId, who.contactId, [PLAN_TAG]);
    return true;
  });
  if (done) await shareResponse(seen.id);
}

/** Runs every few minutes in the worker: what was left halfway, and what the CRM did not get. */
export async function sweepLeads() {
  const waiting = await prisma.leadResponse.findMany({
    where: { status: "WRITING", updatedAt: { lt: new Date(Date.now() - STUCK_MS) } },
    select: { id: true, tries: true },
    take: 50,
  });
  for (const { id, tries } of waiting) {
    // It died while writing the last one it was allowed.
    if (tries >= MAX_TRIES) await prisma.leadResponse.updateMany({ where: { id, status: "WRITING" }, data: { status: "FAILED", problem: "El plan no ha salido después de varios intentos" } });
    else await queuePlan(id);
  }
  const unshared = await prisma.leadResponse.findMany({
    where: {
      status: "READY",
      contactId: { not: null },
      form: { webhookUrl: { not: null } },
      sharedAt: null,
      readyAt: { gt: new Date(Date.now() - 60 * 24 * 60 * 60_000), lt: new Date(Date.now() - 60_000) },
    },
    select: { id: true },
    take: 50,
  });
  for (const { id } of unshared) await shareResponse(id);
}

/** Lets a plan that did not come out be written again. */
export async function retryLead(id: string, instagramAccountId: string) {
  const again = await prisma.leadResponse.updateMany({ where: { id, instagramAccountId, status: "FAILED" }, data: { status: "WRITING", tries: 0, problem: null, alertedAt: null } });
  if (again.count === 1) await queuePlan(id);
  return again.count === 1;
}

export const emailOf = (response: Pick<LeadResponse, "content" | "answers">) => {
  const content = parseContent(response.content);
  return content ? answerTo(content, readAnswers(content, response.answers), "email").toLowerCase() : "";
};
