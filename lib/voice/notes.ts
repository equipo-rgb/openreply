/** The audios people have sent, by the id of their message. */
import { prisma } from "@/lib/db/client";
import { audioText } from "@/lib/flows/definition";

export interface Note {
  /** What was heard, or null. */
  heard: string | null;
  text: string;
  at: Date;
}
export type Notes = Map<string, Note>;

export async function readNotes(instagramAccountId: string, contactId: string): Promise<Notes> {
  const notes = await prisma.voiceNote.findMany({
    where: { instagramAccountId, contactId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return new Map(
    notes.map((note) => [
      note.id,
      { heard: note.text, at: note.createdAt, text: note.text ? audioText(note.text) : "🎤 Audio que no se entiende" },
    ])
  );
}

/**
 * Tells apart what was spoken and what was typed in a message. Several sent in
 * a row can be kept as one, a line each, under the id of the first.
 */
export function tellApart(notes: Notes, id: string, text: string): { marked: string; typed: string } {
  const own = notes.get(id);
  if (own && own.heard === null) return { marked: own.text, typed: "" };
  const lines = text.split("\n");
  if (!own && lines.length === 1) return { marked: text, typed: text };
  const heard = new Set([...notes.values()].map((note) => note.heard));
  // The last one may have been cut short to fit.
  const spoken = (line: string) => heard.has(line) || (lines.length === 1 && own?.heard?.startsWith(line) === true);
  return {
    marked: lines.map((line) => (spoken(line) ? audioText(line) : line)).join("\n"),
    typed: lines.filter((line) => !spoken(line)).join("\n"),
  };
}
