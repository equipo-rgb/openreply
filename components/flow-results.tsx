/** How far people get in a conversation. */
import type { Results } from "@/lib/flows/results";

const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : "");

export default function FlowResults({ results }: { results: Results }) {
  const { started, answered, opened, handedOver, choices } = results;
  if (started === 0) return null;
  const bar = (title: string, count: number) => (
    <li key={title} className="space-y-1.5 text-sm">
      <span className="flex justify-between gap-3">
        <span className="min-w-0 break-words">{title}</span>
        <span className="ui-tabular shrink-0"><strong className="font-semibold">{count}</strong> <span className="text-muted">{share(count, started)}</span></span>
      </span>
      <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-surface-hover">
        <span className="block h-full rounded-full bg-accent" style={{ width: share(count, started).replace(" ", "") }} />
      </span>
    </li>
  );
  return (
    <div className="mb-8 space-y-6">
      <ul className="space-y-4" aria-label="Resultados">
        {bar("Empezaron", started)}
        {bar("Contestaron algo", answered)}
        {bar("Abrieron un enlace", opened)}
        {bar("Tuviste que contestar tú", handedOver)}
      </ul>
      {choices.map(({ stepId, options }) => (
        <div key={stepId}>
          <h3 className="mb-3 text-base font-medium">Qué eligieron</h3>
          <ul className="space-y-4">{options.map(({ title, count }) => bar(title, count))}</ul>
        </div>
      ))}
    </div>
  );
}
