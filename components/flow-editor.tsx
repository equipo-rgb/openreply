"use client";

/** Editor of a conversation: boxes and arrows on a computer, a list on a phone. */
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AccountOption } from "@/components/account-select";
import FlowCanvas, { START } from "@/components/flow-canvas";
import { StartForm, StepForm } from "@/components/flow-forms";
import FlowPreview, { NEW_TRIAL, type Trial } from "@/components/flow-preview";
import { findStep, reachableIds, type FlowStep, type FlowTrigger } from "@/lib/flows/definition";
import { choose, describeStart, missing, removeStep, startAt, stepName, type Choice, type Output } from "@/lib/flows/edit";
import { simulate } from "@/lib/flows/simulate";

export interface FlowDraft {
  name: string;
  instagramAccountId: string;
  trigger: FlowTrigger;
  keywords: string[];
  wholeWordMatch: boolean;
  /** After any campaign, or with any answer to a story. */
  matchAll: boolean;
  campaignIds: string[];
  startDelayMinutes: number;
  steps: FlowStep[];
}

const STARTER: FlowDraft = {
  name: "",
  instagramAccountId: "",
  trigger: "KEYWORD",
  keywords: ["EMPEZAR"],
  wholeWordMatch: true,
  matchAll: false,
  campaignIds: [],
  startDelayMinutes: 2,
  steps: [
    {
      id: "inicio",
      type: "question",
      text: "Buenas {username}! Gracias por escribirme. En qué te puedo ayudar? Elige abajo o cuéntamelo por aquí.",
      saveAs: "Qué busca",
      options: [
        { title: "Quiero aprender", next: "aprender" },
        { title: "Es para mi empresa", next: "persona" },
      ],
      next: "persona",
    },
    { id: "aprender", type: "message", text: "Genial, aquí lo tienes todo:", links: [{ title: "Ver más", url: "" }], next: null },
    { id: "persona", type: "handoff", text: "Perfecto. Te leo y te contesto en cuanto pueda." },
  ],
};

const WIDE = "(min-width: 1024px)";
function watchWidth(changed: () => void) {
  const media = window.matchMedia(WIDE);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}

export default function FlowEditor({
  flowId,
  initial,
  toolbar,
  people,
}: {
  flowId?: string;
  initial?: FlowDraft;
  toolbar?: React.ReactNode;
  people?: React.ReactNode;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<FlowDraft>(initial ?? STARTER);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState(START);
  const [panel, setPanel] = useState<"edit" | "try" | "people" | null>(null);
  const [trial, setTrial] = useState<Trial>(NEW_TRIAL);
  const [tags, setTags] = useState<string[]>([]);
  const wide = useSyncExternalStore(watchWidth, () => window.matchMedia(WIDE).matches, () => null);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (flowId) return;
    fetch("/api/dashboard/stats")
      .then((response) => response.json())
      .then((payload) => {
        if (!payload.success) return;
        const list: AccountOption[] = payload.data.instagramAccounts ?? [];
        setAccounts(list);
        setDraft((current) => ({
          ...current,
          instagramAccountId: current.instagramAccountId || (list[0]?.id ?? ""),
        }));
      })
      .catch(() => setError("No se han podido cargar tus cuentas de Instagram. Recarga la página."));
  }, [flowId]);

  useEffect(() => {
    fetch("/api/contacts")
      .then((response) => response.json())
      .then((payload) => setTags(payload.success ? payload.data.tags : []))
      .catch(() => setTags([]));
  }, []);

  const change = (part: Partial<FlowDraft>) => {
    setSaved(null);
    setError(null);
    setDirty(true);
    setDraft((current) => ({ ...current, ...part }));
  };
  function select(id: string) {
    setSelected(id);
    setPanel("edit");
  }
  function pick(stepId: string, output: Output | "add", choice: Choice) {
    const result = choose(draft.steps, stepId, output, choice);
    change({ steps: result.steps });
    // What still has to be filled in is what opens next.
    if (result.created) select(result.created);
    else if (choice.do === "link" || output === "add") select(stepId);
  }

  async function save() {
    // Says which box it is, and opens it, instead of leaving them to look.
    const unfinished = draft.steps.find((step) => missing(step));
    if (unfinished) {
      select(unfinished.id);
      setError(`${stepName(draft.steps, unfinished.id)}: ${missing(unfinished)?.toLowerCase()}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Nobody should be stopped by a name: how it begins says enough.
      const name = draft.name.trim() || describeStart(draft).slice(0, 100);
      const { instagramAccountId, ...content } = { ...draft, name };
      const response = await fetch(flowId ? `/api/flows/${flowId}` : "/api/flows", {
        method: flowId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(flowId ? content : { ...content, instagramAccountId }),
      });
      const payload = await response.json();
      if (!payload.success) {
        setError(payload.error === "Forbidden" ? "Tu usuario no puede cambiar conversaciones." : payload.error);
        return;
      }
      setDraft((current) => ({ ...current, name: current.name.trim() || name }));
      setDirty(false);
      if (flowId) setSaved(payload.clashes);
      else router.push(`/flows/${payload.data.id}`);
    } catch {
      setError("No se ha podido guardar. Tus cambios siguen aquí: vuelve a intentarlo.");
    } finally {
      setSaving(false);
    }
  }

  const opening = {
    KEYWORD: draft.keywords[0] ?? "(Escribe una palabra)",
    STORY: draft.matchAll ? "(Contesta a una historia)" : (draft.keywords[0] ?? "(Escribe una palabra)"),
    RESOURCE: "(Acaba de recibir tu recurso)",
    FOLLOW: "(Empieza a seguirte)",
  }[draft.trigger];
  const startForm = <StartForm draft={draft} accounts={flowId ? undefined : accounts} onChange={change} />;
  const stepForm = (step: FlowStep) => (
    <StepForm
      key={step.id}
      step={step}
      steps={draft.steps}
      tags={tags}
      onChange={(updated) => change({ steps: draft.steps.map((other) => (other.id === updated.id ? updated : other)) })}
      onChoose={(output, choice) => pick(step.id, output, choice)}
      onRemove={
        step.id === draft.steps[0]?.id
          ? undefined
          : () => {
              change({ steps: removeStep(draft.steps, step.id) });
              setSelected(START);
              setPanel(null);
            }
      }
    />
  );
  const preview = <FlowPreview accountId={draft.instagramAccountId} steps={draft.steps} opening={opening} trial={trial} onTrial={setTrial} onDemand={!wide} />;
  const notice = error ? (
    <div role="alert" className="flex items-start gap-3 rounded-xl border border-error/50 bg-[var(--ui-elevated)] p-3 pl-4 text-sm shadow-2xl">
      <p className="flex-1 py-1">{error}</p>
      <button type="button" className="px-2 py-1 font-medium" onClick={() => setError(null)}>Cerrar</button>
    </div>
  ) : saved ? (
    <div role="status" className="flex items-start gap-3 rounded-xl border border-success/50 bg-[var(--ui-elevated)] p-3 pl-4 text-sm shadow-2xl">
      <div className="flex-1 space-y-2 py-1">
        <p>Guardado. Quien ya estuviera a medias sigue con la versión de antes.</p>
        {saved.map((clash) => <p key={clash} className="text-warning">{clash}</p>)}
      </div>
      <button type="button" className="px-2 py-1 font-medium" onClick={() => setSaved(null)}>Cerrar</button>
    </div>
  ) : null;
  const chosen = findStep(draft.steps, selected);
  const here = panel === "try" ? simulate(draft.steps, trial.replies, trial.decisions) : null;
  const reached = reachableIds(draft.steps);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input className="ui-field min-w-40 flex-1 text-base font-medium" aria-label="Nombre de la conversación" value={draft.name} maxLength={100} placeholder="Nombre (opcional)" onChange={(event) => change({ name: event.target.value })} />
        {toolbar}
        {people && wide && <button type="button" className="ui-button" aria-pressed={panel === "people"} onClick={() => setPanel(panel === "people" ? null : "people")}>Resultados</button>}
        {wide ? (
          <button type="button" className="ui-button" aria-pressed={panel === "try"} onClick={() => { setTrial(NEW_TRIAL); setPanel(panel === "try" ? null : "try"); }}>Probar</button>
        ) : (
          <>
            {people && <a className="ui-button" href="#resultados">Resultados</a>}
            <a className="ui-button" href="#probar">Probar</a>
          </>
        )}
        <button type="button" className={`ui-button ${dirty || !flowId ? "ui-button-primary" : "disabled:opacity-100"}`} onClick={() => void save()} disabled={saving || (!dirty && !!flowId)} aria-busy={saving}>
          {saving ? "Guardando…" : !flowId ? "Crear conversación" : dirty ? "Guardar cambios" : "Guardado"}
        </button>
      </div>
      {!wide && notice}
      {!flowId && <p className="text-sm">Es un ejemplo: {wide ? <>toca una caja para cambiarla y pulsa el <strong className="text-accent">+</strong> verde para seguir la conversación</> : "cambia los textos a tu gusto"}. Se crea apagada, no escribe a nadie hasta que la actives.</p>}

      {wide === null && <div className="panel h-96 rounded-xl" aria-label="Cargando" />}
      {wide === true && (
        <div className="relative h-[calc(100dvh-17rem)] min-h-[440px]">
          <FlowCanvas
            draft={draft}
            selected={panel === "edit" ? selected : ((here?.waiting ?? here?.thinking)?.id ?? null)}
            covered={panel ? 364 : 0}
            onSelect={select}
            onSteps={(steps) => change({ steps })}
            onStart={(id) => change({ steps: startAt(draft.steps, id) })}
            onChoose={pick}
          />
          {notice && <div className="absolute left-3 top-3 z-10 w-[min(28rem,calc(100%-24rem))]">{notice}</div>}
          {panel && (
            <aside className="absolute inset-y-3 right-3 flex w-[340px] flex-col rounded-xl border border-border-hover bg-surface shadow-2xl">
              <div className="flex items-center justify-between gap-3 border-b border-border py-2 pl-4 pr-2">
                <h2 className="text-base font-medium">{panel === "edit" ? (chosen ? stepName(draft.steps, chosen.id) : "Cuándo empieza") : panel === "try" ? "Probar" : "Resultados"}</h2>
                <button type="button" className="min-h-11 rounded-lg px-3 text-sm font-medium hover:bg-surface-hover" onClick={() => setPanel(null)}>{panel === "edit" ? "Listo" : "Cerrar"}</button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {panel === "edit" && (chosen ? stepForm(chosen) : startForm)}
                {panel === "try" && preview}
                {panel === "people" && people}
              </div>
            </aside>
          )}
        </div>
      )}
      {wide === false && (
        <div className="space-y-4">
          <section className="panel space-y-5 rounded-xl p-5">
            <h2 className="text-base font-medium">Cuándo empieza</h2>
            {startForm}
          </section>
          {draft.steps.map((step) => (
            <section key={step.id} className="panel space-y-5 rounded-xl p-5">
              <h2 className="text-base font-medium">{stepName(draft.steps, step.id)}</h2>
              {!reached.has(step.id) && <p className="text-xs text-warning">Ningún botón ni mensaje lleva aquí, así que no le llega a nadie.</p>}
              {stepForm(step)}
            </section>
          ))}
          <section id="probar" className="panel scroll-mt-4 rounded-xl p-5">{preview}</section>
          {people && <section id="resultados" className="panel scroll-mt-4 rounded-xl p-5"><h2 className="mb-4 text-base font-medium">Resultados</h2>{people}</section>}
        </div>
      )}
    </div>
  );
}
