/** The audios people have sent, by the id of their message. */
import { prisma } from "@/lib/db/client";
import { audioText } from "@/lib/flows/definition";

export interface Note {
  text: string;
  at: Date;
}

export async function readNotes(instagramAccountId: string, contactId: string): Promise<Map<string, Note>> {
  const notes = await prisma.voiceNote.findMany({
    where: { instagramAccountId, contactId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return new Map(
    notes.map((note) => [note.id, { at: note.createdAt, text: note.text ? audioText(note.text) : "🎤 Audio que no se entiende" }])
  );
}
