/**
 * Mounts an account's AI and conversations from a private file, and examines it.
 *
 *   npx tsx scripts/setter.ts montar [--guardar] [--en-marcha] < plan.json
 *   npx tsx scripts/setter.ts examen [--json] < plan.json
 *
 * Without --guardar it only says what it would change. The exam talks to the
 * real Claude of that account, costs a few cents and sends nothing to anybody.
 */
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/db/client";
import { takeExam } from "@/lib/setup/exam";
import { mount, PlanProblem, readPlan } from "@/lib/setup/plan";

const WHO = { person: "Persona", account: "Cuenta ", note: "      ·" } as const;

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  if (command !== "montar" && command !== "examen") throw new PlanProblem("Dime qué hacer: montar o examen");
  const plan = readPlan(readFileSync(0, "utf8"));
  if (command === "montar") {
    console.log((await mount(plan, { write: flags.includes("--guardar"), live: flags.includes("--en-marcha") })).join("\n"));
    return;
  }
  const { results, costMicros, reads } = await takeExam(plan);
  if (flags.includes("--json")) console.log(JSON.stringify(results));
  else
    for (const { name, lines, failures, remarks } of results) {
      console.log(`\n${failures.length > 0 ? "MAL " : "BIEN"} ${name}`);
      for (const line of lines) console.log(`  ${WHO[line.from]} ${line.text}`);
      for (const text of failures) console.log(`  MAL: ${text}`);
      for (const text of remarks) console.log(`  Ojo: ${text}`);
    }
  const passed = results.filter((result) => result.failures.length === 0).length;
  console.error(`\n${passed} de ${results.length} bien. Ha costado ${(costMicros / 1_000_000).toFixed(3)} dólares`);
  if (reads.read > 0)
    console.error(`Jev ha leído ${reads.read} mensajes por ${(reads.costMicros / 1_000_000).toFixed(4)} dólares y ha resuelto ${reads.settled} sin Claude`);
  if (passed < results.length) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof PlanProblem ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
