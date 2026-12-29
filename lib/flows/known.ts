/** What a person has told about themselves, from everything they have answered. */
import type { FlowAnswer } from "./run";

/** Names given to the AI's own notes, which are not answers of the person. */
const INTERNAL = new Set(["Camino", "Motivo"]);

/** False for what the AI noted down for the owner. */
export const saidByThem = (answer: FlowAnswer) => !INTERNAL.has(answer.saveAs);

export interface Known {
  name: string;
  value: string;
}

/** The latest value under each name. `answers` go from the oldest on. */
export function whatTheyTold(answers: FlowAnswer[]): Known[] {
  const told = new Map<string, string>();
  for (const { saveAs, value } of answers.filter(saidByThem)) {
    if (!saveAs) continue;
    told.delete(saveAs);
    told.set(saveAs, value);
  }
  return [...told].map(([name, value]) => ({ name, value }));
}
