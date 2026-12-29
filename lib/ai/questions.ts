/** What the AI could not answer, together with how often it comes up. */
import { prisma } from "@/lib/db/client";
import { normalize } from "@/lib/flows/definition";
import { saveSettingsSchema } from "./settings";
import { oneQuestion } from "./think";

export interface Question {
  /** The same for as long as it is open, whoever else asks it. */
  key: string;
  accountId: string;
  accountName: string;
  text: string;
  /** Everyone who asked, the latest first. */
  people: Array<{ id: string; name: string | null }>;
  /** The rows it stands for. */
  ids: string[];
}

/** Words that do not tell one question from another. */
const EMPTY = new Set("a al como cual de del el en es esta este hay la las lo los me mi o para por pueden puede puedo que se si son su te tiene tienen tu un una y".split(" "));

/**
 * Whether two questions are the same with other words around them. Strict on
 * purpose: joining two different ones would hide the second from the owner.
 */
export function sameQuestion(one: string, other: string): boolean {
  const words = (text: string) =>
    new Set(
      normalize(text)
        .split(" ")
        .filter((word) => word && !EMPTY.has(word))
        .map((word) => (word.length > 4 ? word.replace(/s$/, "") : word))
    );
  const [a, b] = [words(one), words(other)];
  if (!a.size || !b.size) return normalize(one) === normalize(other);
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / (a.size + b.size - shared) >= 0.75;
}

export async function listQuestions(workspaceId: string): Promise<Question[]> {
  const rows = await prisma.openQuestion.findMany({
    where: { closedAt: null, instagramAccount: { workspaceId } },
    include: { instagramAccount: { select: { username: true } } },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  const grouped = new Map<string, Question>();
  for (const row of rows) {
    const key = `${row.instagramAccountId}:${normalize(row.text)}`;
    const found = grouped.get(key) ?? {
      key, accountId: row.instagramAccountId, accountName: row.instagramAccount.username, text: row.text, people: [], ids: [],
    };
    grouped.set(key, found);
    found.ids.push(row.id);
    if (!found.people.some((person) => person.id === row.contactId)) found.people.push({ id: row.contactId, name: row.contactName });
  }
  // What several people ask goes first.
  return [...grouped.values()].sort((a, b) => b.people.length - a.people.length);
}

const CLOSED = "Esa pregunta ya estaba contestada.";

/** Adds the answer to what the AI knows, and gives back the line it wrote. */
export async function answerQuestions(
  workspaceId: string,
  ids: string[],
  question: string,
  answer: string
): Promise<{ added: string } | { problem: string }> {
  const row = await prisma.openQuestion.findFirst({
    where: { id: { in: ids }, closedAt: null, instagramAccount: { workspaceId } },
    select: { instagramAccountId: true },
  });
  if (!row) return { problem: CLOSED };
  const { instagramAccountId } = row;
  // The AI may repeat what is stated there, so only the answer can state things.
  const asked = oneQuestion(question);
  if (!asked) return { problem: "Escribe la pregunta en una sola frase, sin enlaces." };
  const added = `${asked} ${answer.trim()}`;
  return prisma.$transaction(async (tx) => {
    // Two answers at once would otherwise leave only the last one.
    await tx.$executeRaw`SELECT 1 FROM "AiSettings" WHERE "instagramAccountId" = ${instagramAccountId} FOR UPDATE`;
    const settings = await tx.aiSettings.findUnique({ where: { instagramAccountId }, select: { faq: true } });
    // Answered from another screen while this one waited.
    if ((await tx.openQuestion.count({ where: { id: { in: ids }, instagramAccountId, closedAt: null } })) === 0) return { problem: CLOSED };
    if (!settings) return { problem: "Antes tienes que configurar la IA de esa cuenta." };
    const faq = saveSettingsSchema.shape.faq.safeParse([settings.faq.trim(), added].filter(Boolean).join("\n"));
    if (!faq.success) return { problem: "Ya no caben más preguntas. Resume las que tienes en Configurar." };
    await tx.aiSettings.update({ where: { instagramAccountId }, data: { faq: faq.data } });
    await tx.openQuestion.updateMany({ where: { id: { in: ids }, instagramAccountId }, data: { closedAt: new Date() } });
    return { added };
  });
}

export async function discardQuestions(workspaceId: string, ids: string[]) {
  await prisma.openQuestion.updateMany({
    where: { id: { in: ids }, closedAt: null, instagramAccount: { workspaceId } },
    data: { closedAt: new Date() },
  });
}
