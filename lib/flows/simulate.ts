/** Walks a flow without sending anything, for the preview in the editor. */
import type { Decision, Line } from "@/lib/ai/think";
import {
  audioText,
  findStep,
  MAX_STEPS,
  renderFlowText,
  resolveText,
  type AiStep,
  type FlowStep,
  type QuestionStep,
} from "./definition";

export interface PreviewLine {
  from: "account" | "person" | "note";
  text: string;
  /** Played instead of the text, which is then what it says. */
  audio?: { id: string; seconds: number };
  buttons?: Array<{ title: string; link: boolean }>;
}

export interface Preview {
  lines: PreviewLine[];
  /** The box on screen, when it is the person's turn. */
  waiting: QuestionStep | AiStep | null;
  /** The box whose next answer has to be asked for. */
  thinking: AiStep | null;
}

/** `decisions` are the AI's answers so far, in the order they were given. */
export function simulate(
  steps: FlowStep[],
  replies: string[],
  decisions: Decision[] = [],
  username = "laura"
): Preview {
  const lines: PreviewLine[] = [];
  const pending = [...replies];
  const decided = [...decisions];
  const stop = (part: Partial<Preview> = {}): Preview => ({ lines, waiting: null, thinking: null, ...part });
  const note = (text: string) => lines.push({ from: "note", text });
  let step: FlowStep | undefined = steps[0];
  // Bounded even while the flow being edited still has a mistake in it.
  for (let count = 0; step && count < MAX_STEPS + replies.length + decisions.length + 1; count += 1) {
    if (step.type === "ai") {
      const box: AiStep = step;
      let next: string | null | undefined;
      for (let written = 0; next === undefined; written += 1) {
        if (written >= box.maxMessages) {
          note(`La IA ha llegado a ${box.maxMessages} mensajes sin conseguirlo.`);
          next = box.next;
          if (next === null) note(HANDED_OVER);
          break;
        }
        const decision = decided.shift();
        if (!decision) return stop({ thinking: box });
        if (decision.message) lines.push({ from: "account", text: decision.message });
        if (decision.warning) note(`Esto esperaría tu visto bueno. ${decision.warning}.`);
        if (decision.action === "person") {
          note(HANDED_OVER);
          return stop();
        }
        if (decision.action === "exit") {
          const exit = decision.exit === null ? undefined : box.options[decision.exit];
          note(`La IA elige: ${exit?.title ?? "seguir"}`);
          next = exit ? exit.next : box.next;
          break;
        }
        if (decision.action === "silence") note("La IA no contesta a esto.");
        const reply = pending.shift();
        if (reply === undefined) return stop({ waiting: box });
        lines.push({ from: "person", text: reply });
      }
      if (next === null && lines.at(-1)?.text === HANDED_OVER) return stop();
      step = findStep(steps, next);
      continue;
    }
    const text = renderFlowText(step.text, username);
    if (step.type === "handoff") {
      if (text) lines.push({ from: "account", text });
      note(HANDED_OVER);
      return stop();
    }
    if (step.type === "message") {
      lines.push({ from: "account", text, audio: step.audio, buttons: step.links.map(({ title }) => ({ title, link: true })) });
      step = findStep(steps, step.next);
      continue;
    }
    lines.push({
      from: "account",
      text,
      audio: step.audio,
      buttons: step.options.map(({ title, url }) => ({ title, link: url !== undefined })),
    });
    const reply = pending.shift();
    if (reply === undefined) return stop({ waiting: step });
    const resolved = resolveText(step, reply);
    lines.push({ from: "person", text: resolved.value });
    step = findStep(steps, resolved.next);
  }
  if (steps.length > 0) note("Fin de la conversación");
  return stop();
}

const HANDED_OVER = "A partir de aquí te toca a ti. Te llega un aviso a Slack.";

/** What the AI gets to read of a preview. */
export function asConversation(opening: string, lines: PreviewLine[]): Line[] {
  return [
    { from: "person", text: opening },
    ...lines.flatMap(({ from, text, audio }): Line[] =>
      from === "note" || (!text && !audio) ? [] : [{ from, text: audio ? audioText(text) : text }]
    ),
  ];
}
