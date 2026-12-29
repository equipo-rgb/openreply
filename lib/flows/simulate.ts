/** Walks a flow without sending anything, for the preview in the editor. */
import { findStep, MAX_STEPS, renderFlowText, resolveText, type FlowStep, type QuestionStep } from "./definition";

export interface PreviewLine {
  from: "account" | "person" | "note";
  text: string;
  buttons?: Array<{ title: string; link: boolean }>;
}

export interface Preview {
  lines: PreviewLine[];
  /** The question on screen, when it is the person's turn. */
  waiting: QuestionStep | null;
}

export function simulate(steps: FlowStep[], replies: string[], username = "laura"): Preview {
  const lines: PreviewLine[] = [];
  const pending = [...replies];
  let step: FlowStep | undefined = steps[0];
  // Bounded even while the flow being edited still has a mistake in it.
  for (let count = 0; step && count < MAX_STEPS + replies.length + 1; count += 1) {
    const text = renderFlowText(step.text, username);
    if (step.type === "handoff") {
      if (text) lines.push({ from: "account", text });
      lines.push({ from: "note", text: "El bot se para. Te llega un aviso a Slack y sigues tú." });
      return { lines, waiting: null };
    }
    if (step.type === "message") {
      lines.push({ from: "account", text, buttons: step.links.map(({ title }) => ({ title, link: true })) });
      step = findStep(steps, step.next);
      continue;
    }
    lines.push({
      from: "account",
      text,
      buttons: step.options.map(({ title, url }) => ({ title, link: url !== undefined })),
    });
    const reply = pending.shift();
    if (reply === undefined) return { lines, waiting: step };
    const resolved = resolveText(step, reply);
    lines.push({ from: "person", text: resolved.value });
    step = findStep(steps, resolved.next);
  }
  if (steps.length > 0) lines.push({ from: "note", text: "Fin de la conversación" });
  return { lines, waiting: null };
}
