/** How a conversation is going: how many get to each point. */
import { prisma } from "@/lib/db/client";
import { normalize, type FlowStep } from "./definition";
import { saidByThem } from "./known";
import { readAnswers, type FlowAnswer } from "./run";

export interface Passage {
  answers: FlowAnswer[];
  /** They wrote something to the AI. */
  talked: boolean;
  opened: boolean;
  handedOver: boolean;
}

export interface Results {
  started: number;
  answered: number;
  opened: number;
  handedOver: number;
  /** Which way they went, box by box, in the order of the conversation. */
  choices: Array<{ stepId: string; options: Array<{ title: string; count: number }> }>;
}

export function countResults(passages: Passage[], steps: FlowStep[]): Results {
  const count = (test: (passage: Passage) => boolean) => passages.filter(test).length;
  return {
    started: passages.length,
    answered: count(({ answers, talked }) => talked || answers.some(saidByThem)),
    opened: count(({ opened }) => opened),
    handedOver: count(({ handedOver }) => handedOver),
    choices: steps.flatMap((step) => {
      if (step.type !== "question" && step.type !== "ai") return [];
      const options = step.options.flatMap((option) => {
        if ("url" in option && option.url) return [];
        // By name, not by place: the boxes may have been moved around since.
        const chose = (answer: FlowAnswer) =>
          answer.stepId === step.id &&
          (step.type === "ai" ? answer.saveAs === "Camino" : answer.option !== null) &&
          normalize(answer.value) === normalize(option.title);
        return [{ title: option.title, count: count(({ answers }) => answers.some(chose)) }];
      });
      return options.length > 0 ? [{ stepId: step.id, options }] : [];
    }),
  };
}

export async function readResults(flowId: string, steps: FlowStep[]): Promise<Results> {
  const runs = await prisma.flowRun.findMany({
    where: { flowId },
    orderBy: { createdAt: "desc" },
    take: 5000,
    select: {
      answers: true,
      handedOffAt: true,
      links: { where: { opens: { gt: 0 } }, select: { id: true }, take: 1 },
      aiTurns: { where: { NOT: { said: { equals: [] } } }, select: { id: true }, take: 1 },
    },
  });
  return countResults(
    runs.map((run) => ({
      answers: readAnswers(run.answers),
      talked: run.aiTurns.length > 0,
      opened: run.links.length > 0,
      handedOver: run.handedOffAt !== null,
    })),
    steps
  );
}
