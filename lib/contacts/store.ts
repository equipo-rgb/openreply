/**
 * One record per person and account, put together from what is already stored:
 * the resources they asked for, the links they opened and their conversations.
 */
import { prisma } from "@/lib/db/client";
import { readSaid } from "@/lib/flows/ai-queue";
import { findStep, parseSteps, type FlowTrigger } from "@/lib/flows/definition";
import { readAnswers } from "@/lib/flows/run";
import { recipientTokens } from "@/lib/tracking/server";
import { readNotes, tellApart } from "@/lib/voice/notes";
import type { Contact } from "./filter";

const key = (accountId: string, personId: string) => `${accountId}:${personId}`;

/** Names given to the AI's own notes, which are not answers of the person. */
const INTERNAL = new Set(["Camino", "Motivo"]);

/** What set a conversation off, after its name in the history. */
const HOW: Record<FlowTrigger, (opening: string | null) => string> = {
  KEYWORD: (opening) => (opening ? ` escribiendo «${opening.slice(0, 120)}»` : ""),
  STORY: (opening) => (opening ? ` al contestar a una historia: «${opening.slice(0, 120)}»` : " al contestar a una historia"),
  RESOURCE: (opening) => (opening ? ` después de recibir «${opening}»` : " después de un recurso"),
  FOLLOW: () => " al empezar a seguirte",
};

export async function listContacts(
  workspaceId: string,
  only?: { accountId: string; personId: string }
): Promise<Contact[]> {
  const accounts = await prisma.instagramAccount.findMany({
    where: { workspaceId, ...(only ? { id: only.accountId } : {}) },
    select: { id: true, username: true },
  });
  const instagramAccountId = { in: accounts.map((account) => account.id) };
  const logWhere = {
    instagramAccountId,
    status: { not: "SKIPPED_NO_MATCH" as const },
    ...(only ? { commenterId: only.personId } : {}),
  };
  const contactWhere = { instagramAccountId, ...(only ? { contactId: only.personId } : {}) };
  const [asked, names, campaigns, notes, runs, clicks] = await Promise.all([
    prisma.dmLog.groupBy({
      by: ["instagramAccountId", "commenterId", "automationId"],
      where: logWhere,
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.dmLog.findMany({
      where: { ...logWhere, commenterName: { not: null } },
      distinct: ["instagramAccountId", "commenterId"],
      orderBy: { createdAt: "desc" },
      select: { instagramAccountId: true, commenterId: true, commenterName: true },
    }),
    prisma.automation.findMany({ where: { workspaceId }, select: { id: true, name: true } }),
    prisma.flowContact.findMany({ where: contactWhere }),
    prisma.flowRun.findMany({
      where: contactWhere,
      orderBy: { createdAt: "asc" },
      select: { instagramAccountId: true, contactId: true, contactName: true, status: true, answers: true, updatedAt: true },
    }),
    prisma.linkClick.groupBy({
      by: ["instagramAccountId", "recipientHash"],
      where: {
        instagramAccountId,
        recipientHash: only ? { in: recipientTokens(only.personId) } : { not: null },
      },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
  ]);

  const accountNames = new Map(accounts.map((account) => [account.id, account.username]));
  const campaignNames = new Map(campaigns.map((campaign) => [campaign.id, campaign.name]));
  const clicked = new Map(clicks.map((row) => [key(row.instagramAccountId, row.recipientHash ?? ""), row]));
  const people = new Map<string, Contact>();
  const person = (accountId: string, id: string) => {
    let found = people.get(key(accountId, id));
    if (!found) {
      found = {
        accountId, id, accountName: accountNames.get(accountId) ?? "", name: null, resources: [], asked: 0,
        clicks: 0, answers: [], tags: [], note: null, waiting: false, optedOut: false, lastAt: "",
      };
      people.set(key(accountId, id), found);
    }
    return found;
  };
  const seen = (contact: Contact, at: Date | null) => {
    const iso = at?.toISOString() ?? "";
    if (iso > contact.lastAt) contact.lastAt = iso;
  };

  asked.sort((a, b) => (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0));
  for (const row of asked) {
    const contact = person(row.instagramAccountId, row.commenterId);
    contact.resources.push({
      id: row.automationId,
      name: campaignNames.get(row.automationId) ?? "",
      times: row._count._all,
    });
    contact.asked += row._count._all;
    seen(contact, row._max.createdAt);
  }
  for (const row of names) person(row.instagramAccountId, row.commenterId).name = row.commenterName;
  for (const row of notes) {
    const contact = person(row.instagramAccountId, row.contactId);
    contact.tags = row.tags;
    contact.note = row.note;
    contact.optedOut = row.optedOutAt !== null;
    seen(contact, row.lastInboundAt ?? row.createdAt);
  }
  for (const run of runs) {
    const contact = person(run.instagramAccountId, run.contactId);
    contact.name = run.contactName ?? contact.name;
    contact.waiting = run.status === "HUMAN";
    for (const { saveAs, value } of readAnswers(run.answers)) {
      if (!saveAs || INTERNAL.has(saveAs)) continue;
      contact.answers = [...contact.answers.filter((answer) => answer.name !== saveAs), { name: saveAs, value }];
    }
    seen(contact, run.updatedAt);
  }
  for (const contact of people.values())
    for (const token of recipientTokens(contact.id)) {
      const row = clicked.get(key(contact.accountId, token));
      if (!row) continue;
      contact.clicks += row._count._all;
      seen(contact, row._max.createdAt);
    }
  return [...people.values()];
}

export interface Moment {
  at: string;
  kind: "asked" | "opened" | "said" | "sent" | "failed";
  text: string;
}

/** Everything that has happened with someone, most recent first. */
export async function readHistory(accountId: string, personId: string): Promise<Moment[]> {
  const [notes, logs, clicks, runs] = await Promise.all([
    readNotes(accountId, personId),
    prisma.dmLog.findMany({
      where: { instagramAccountId: accountId, commenterId: personId, status: { not: "SKIPPED_NO_MATCH" } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { createdAt: true, commentId: true, commentText: true, status: true, automation: { select: { name: true } } },
    }),
    prisma.linkClick.findMany({
      where: { instagramAccountId: accountId, recipientHash: { in: recipientTokens(personId) } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { createdAt: true, automation: { select: { name: true } }, trackedLink: { select: { label: true } } },
    }),
    prisma.flowRun.findMany({
      where: { instagramAccountId: accountId, contactId: personId },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { flow: { select: { name: true, trigger: true } }, sends: true, aiTurns: true },
    }),
  ]);
  const moments: Moment[] = [
    // Listed once here, whatever was done with each.
    ...[...notes.values()].map((note): Moment => ({ at: note.at.toISOString(), kind: "said", text: note.text })),
    ...logs.map((log): Moment => ({
      at: log.createdAt.toISOString(),
      kind: log.status === "FAILED" ? "failed" : "asked",
      text: `${log.status === "FAILED" ? "Pidió, pero no le llegó," : "Pidió"} «${log.automation.name}» ${notes.has(log.commentId.slice(3)) ? "con un audio" : `escribiendo «${log.commentText.slice(0, 120)}»`}`,
    })),
    ...clicks.map((click): Moment => ({
      at: click.createdAt.toISOString(),
      kind: "opened",
      text: `Abrió ${click.trackedLink.label ? `«${click.trackedLink.label}»` : "el enlace"} de «${click.automation.name}»`,
    })),
  ];
  for (const run of runs) {
    const steps = parseSteps(run.steps) ?? [];
    moments.push({ at: run.createdAt.toISOString(), kind: "asked", text: `Empezó la conversación «${run.flow.name}»${HOW[run.flow.trigger](run.opening && (tellApart(notes, run.startedBy, run.opening).typed || null))}` });
    for (const send of run.sends)
      if (send.text)
        moments.push(
          send.status === "FAILED"
            ? { at: send.createdAt.toISOString(), kind: "failed", text: `No salió: ${send.text}` }
            : { at: send.createdAt.toISOString(), kind: "sent", text: send.text }
        );
    const said = (at: string, id: string, text: string) => {
      const { typed } = tellApart(notes, id, text);
      if (typed) moments.push({ at, kind: "said", text: typed });
    };
    for (const answer of readAnswers(run.answers))
      if (findStep(steps, answer.stepId)?.type === "question") said(answer.at, answer.inputId, answer.value);
    for (const turn of run.aiTurns) for (const line of readSaid(turn.said)) said(line.at, line.id, line.text);
  }
  return moments.sort((a, b) => b.at.localeCompare(a.at));
}

/** Adds or removes a tag from several people at once. */
export async function tagPeople(people: Array<{ accountId: string; id: string }>, tag: string, on: boolean) {
  await prisma.$transaction(async (tx) => {
    if (on)
      await tx.flowContact.createMany({
        data: people.map((person) => ({ instagramAccountId: person.accountId, contactId: person.id })),
        skipDuplicates: true,
      });
    for (const accountId of new Set(people.map((person) => person.accountId))) {
      const ids = people.filter((person) => person.accountId === accountId).map((person) => person.id);
      if (on)
        await tx.flowContact.updateMany({
          where: { instagramAccountId: accountId, contactId: { in: ids }, NOT: { tags: { has: tag } } },
          data: { tags: { push: tag } },
        });
      else
        await tx.$executeRaw`
          UPDATE "FlowContact" SET "tags" = array_remove("tags", ${tag})
          WHERE "instagramAccountId" = ${accountId} AND "contactId" = ANY(${ids})`;
    }
  });
}

export async function savePerson(accountId: string, personId: string, data: { tags?: string[]; note?: string | null }) {
  await prisma.flowContact.upsert({
    where: { instagramAccountId_contactId: { instagramAccountId: accountId, contactId: personId } },
    create: { instagramAccountId: accountId, contactId: personId, ...data },
    update: data,
  });
}
