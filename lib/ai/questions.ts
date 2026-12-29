/** What the AI could not answer, together with how often it comes up. */
import { prisma } from "@/lib/db/client";
import { normalize } from "@/lib/flows/definition";
import { saveSettingsSchema } from "./settings";
import { oneQuestion } from "./think";

export interface Question {
  accountId: string;
  accountName: string;
  text: string;
  /** Everyone who asked, the latest first. */
  people: Array<{ id: string; name: string | null }>;
  /** The rows it stands for. */
  ids: string[];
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
      accountId: row.instagramAccountId, accountName: row.instagramAccount.username, text: row.text, people: [], ids: [],
    };
    grouped.set(key, found);
    found.ids.push(row.id);
    if (!found.people.some((person) => person.id === row.contactId)) found.people.push({ id: row.contactId, name: row.contactName });
  }
  // What several people ask goes first.
  return [...grouped.values()].sort((a, b) => b.people.length - a.people.length);
}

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
  if (!row) return { problem: "Esa pregunta ya estaba contestada." };
  const { instagramAccountId } = row;
  // The AI may repeat what is stated there, so only the answer can state things.
  const asked = oneQuestion(question);
  if (!asked) return { problem: "Escribe la pregunta en una sola frase, sin enlaces." };
  const added = `${asked} ${answer.trim()}`;
  return prisma.$transaction(async (tx) => {
    // Two answers at once would otherwise leave only the last one.
    await tx.$executeRaw`SELECT 1 FROM "AiSettings" WHERE "instagramAccountId" = ${instagramAccountId} FOR UPDATE`;
    const settings = await tx.aiSettings.findUnique({ where: { instagramAccountId }, select: { faq: true } });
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
