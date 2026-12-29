/** Writes the plan of each made-up person in the file, with the real Claude and without saving anything. */
import { connectionOf } from "@/lib/ai/claude";
import { defaults } from "@/lib/ai/settings";
import { NoAnswer } from "@/lib/ai/think";
import { anonymous, firstMissing, fits, readAnswers } from "@/lib/forms/definition";
import { writePlan, type Plan as Written } from "@/lib/forms/plan";
import { findAccount, PlanProblem, type Plan } from "./plan";

export interface Tried {
  name: string;
  fits: boolean;
  plan: Written | null;
  problem: string | null;
  seconds: number;
  costMicros: number;
}

export async function tryPlans(file: Plan): Promise<Tried[]> {
  const account = await findAccount(file.account);
  const connection = connectionOf(account.aiSettings);
  if (!connection) throw new PlanProblem(`La IA de @${account.username} todavía no está conectada con Claude`);
  const { about, voice } = { ...defaults(account.username), ...account.aiSettings, ...file.ai };
  return Promise.all(
    file.forms.flatMap(({ content, playbook, model, effort, examples }) =>
      examples.map(async ({ name, answers: raw }) => {
        const answers = readAnswers(content, raw);
        const missing = firstMissing(content, answers);
        if (missing) throw new PlanProblem(`«${name}»: falta contestar «${missing.title}»`);
        const tried: Tried = { name, fits: fits(content, answers), plan: null, problem: null, seconds: 0, costMicros: 0 };
        const began = Date.now();
        try {
          tried.plan = await writePlan({
            connection,
            model,
            effort,
            writer: { username: account.username, about, voice, playbook },
            answers: anonymous(content, answers),
            // Not on the day's account: trying plans must never leave the followers without an answer.
            onCost: async (cost) => void (tried.costMicros += cost),
          });
        } catch (error) {
          if (!(error instanceof NoAnswer)) throw error;
          tried.problem = error.message;
        }
        tried.seconds = Math.round((Date.now() - began) / 1000);
        return tried;
      })
    )
  );
}
