"use client";

/** Editor of a conversation: how it starts, its steps and a chat to try it. */
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import FlowPreview from "@/components/flow-preview";
import KeywordInput from "@/components/keyword-input";
import {
  MAX_BUTTON_TITLE,
  MAX_OPTIONS,
  MAX_STEPS,
  MAX_TEXT,
  MAX_TEXT_WITH_BUTTONS,
  reachableIds,
  type FlowStep,
} from "@/lib/flows/definition";

export interface FlowDraft {
  name: string;
  instagramAccountId: string;
  trigger: "KEYWORD" | "FOLLOW";
  keywords: string[];
  wholeWordMatch: boolean;
  steps: FlowStep[];
}

type StepType = FlowStep["type"];

const TYPE_NAMES: Record<StepType, string> = {
  message: "Mensaje",
  question: "Pregunta",
  handoff: "Contesto yo",
};

function emptyStep(type: StepType): FlowStep {
  const id = `p${Math.random().toString(36).slice(2, 10)}`;
  if (type === "message") return { id, type, text: "", links: [], next: null };
  if (type === "question") return { id, type, text: "", saveAs: "", options: [], next: null };
  return { id, type, text: "" };
}

const STARTER: FlowDraft = {
  name: "",
  instagramAccountId: "",
  trigger: "KEYWORD",
  keywords: ["EMPEZAR"],
  wholeWordMatch: true,
  steps: [
    {
      id: "inicio",
      type: "question",
      text: "¡Buenas, {username}! Gracias por escribirme. ¿En qué te puedo ayudar? Elige abajo o cuéntamelo por aquí.",
      saveAs: "Qué busca",
      options: [
        { title: "Quiero aprender", next: "aprender" },
        { title: "Es para mi empresa", next: "persona" },
      ],
      next: "persona",
    },
    { id: "aprender", type: "message", text: "Genial, aquí lo tienes todo:", links: [{ title: "Ver más", url: "" }], next: null },
    { id: "persona", type: "handoff", text: "Perfecto, te leo y te contesto yo en cuanto pueda." },
  ],
};

export default function FlowEditor({
  flowId,
  initial,
  children,
}: {
  flowId?: string;
  initial?: FlowDraft;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<FlowDraft>(initial ?? STARTER);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);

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

  const change = (part: Partial<FlowDraft>) => {
    setSaved(null);
    setDraft((current) => ({ ...current, ...part }));
  };
  const changeStep = (step: FlowStep) =>
    change({ steps: draft.steps.map((other) => (other.id === step.id ? step : other)) });

  /** Points a button or a path at a step, creating the step when asked to. */
  function link(step: FlowStep, value: string, apply: (next: string | null) => FlowStep) {
    if (!value.startsWith("new:")) return changeStep(apply(value || null));
    const created = emptyStep(value.slice(4) as StepType);
    const updated = apply(created.id);
    change({ steps: [...draft.steps.map((other) => (other.id === step.id ? updated : other)), created] });
  }

  function removeStep(id: string) {
    const clear = (next: string | null) => (next === id ? null : next);
    change({
      steps: draft.steps
        .filter((step) => step.id !== id)
        .map((step) =>
          step.type === "message"
            ? { ...step, next: clear(step.next) }
            : step.type === "question"
              ? {
                  ...step,
                  next: clear(step.next),
                  options: step.options.map((option) => ({ ...option, next: clear(option.next) })),
                }
              : step
        ),
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const { instagramAccountId, ...content } = draft;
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
      if (flowId) setSaved(payload.clashes);
      else router.push(`/flows/${payload.data.id}`);
    } catch {
      setError("No se ha podido guardar. Tus cambios siguen aquí: vuelve a intentarlo.");
    } finally {
      setSaving(false);
    }
  }

  const reached = reachableIds(draft.steps);
  const opening =
    draft.trigger === "FOLLOW" ? "(Empieza a seguirte)" : (draft.keywords[0] ?? "(Escribe una palabra)");

  return (
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <section className="panel space-y-5 rounded-xl p-5 sm:p-6">
            <h2 className="text-base font-medium">Cómo empieza</h2>
            <label className="flex flex-col gap-2">
              <span className="ui-label">Nombre, solo lo ves tú</span>
              <input className="ui-field" value={draft.name} maxLength={100} placeholder="Empezar" onChange={(e) => change({ name: e.target.value })} />
            </label>
            {!flowId && accounts.length > 1 && (
              <AccountSelect accounts={accounts} includeAll={false} value={draft.instagramAccountId} onChange={(id) => change({ instagramAccountId: id })} />
            )}
            <fieldset className="grid gap-3 sm:grid-cols-2">
              <legend className="ui-label mb-2">Se abre cuando alguien</legend>
              {([
                ["KEYWORD", "Escribe una palabra", "Por mensaje directo. Es lo que necesitas para la palabra de tu biografía."],
                ["FOLLOW", "Empieza a seguirte", "Le llega a quien además te haya escrito o pulsado un botón en las 24 horas anteriores: Instagram no deja escribir a los demás."],
              ] as const).map(([value, title, help]) => (
                <label key={value} className={`flex cursor-pointer gap-3 rounded-lg border p-4 ${draft.trigger === value ? "border-accent bg-accent/5" : "border-border"}`}>
                  <input type="radio" name="trigger" className="mt-1 accent-[var(--ui-accent)]" checked={draft.trigger === value} onChange={() => change({ trigger: value })} />
                  <span>
                    <span className="block text-sm font-medium">{title}</span>
                    <span className="mt-1 block text-xs text-muted">{help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {draft.trigger === "KEYWORD" && (
              <div className="space-y-3">
                <span className="ui-label">Palabras</span>
                <KeywordInput keywords={draft.keywords} onChange={(keywords) => change({ keywords })} />
                <p className="text-xs text-muted">Vale en mayúsculas o minúsculas, sin acentos o dentro de una frase.</p>
              </div>
            )}
          </section>

          <ol className="space-y-4">
            {draft.steps.map((step, index) => (
              <StepCard
                key={step.id}
                step={step}
                index={index}
                steps={draft.steps}
                onChange={changeStep}
                onLink={(value, apply) => link(step, value, apply)}
                unreachable={!reached.has(step.id)}
                onRemove={index === 0 ? undefined : () => removeStep(step.id)}
              />
            ))}
          </ol>
          <p className="text-xs text-muted">Para añadir otro paso, elige «Crear un paso nuevo» en el desplegable del botón o del mensaje que lleva a él.</p>

          {error && <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">{error}</p>}
          {saved && (
            <div role="status" className="space-y-2 rounded-xl border border-success/30 bg-success/10 p-4 text-sm">
              <p>Guardado. Quien ya estuviera a medias sigue con la versión de antes.</p>
              {saved.map((clash) => <p key={clash} className="text-warning">{clash}</p>)}
            </div>
          )}
          <button type="button" className="ui-button ui-button-primary w-full sm:w-auto" onClick={() => void save()} disabled={saving} aria-busy={saving}>
            {saving ? "Guardando…" : flowId ? "Guardar cambios" : "Crear conversación"}
          </button>
          {!flowId && <p className="text-xs text-muted">Se crea apagada. No escribe a nadie hasta que la actives.</p>}
        </div>
        <div className="min-w-0 space-y-6 xl:sticky xl:top-0">
          <FlowPreview steps={draft.steps} opening={opening} />
          {children}
        </div>
      </div>
  );
}

function StepCard({
  step,
  index,
  steps,
  onChange,
  onLink,
  unreachable,
  onRemove,
}: {
  step: FlowStep;
  index: number;
  steps: FlowStep[];
  onChange: (step: FlowStep) => void;
  onLink: (value: string, apply: (next: string | null) => FlowStep) => void;
  unreachable: boolean;
  onRemove?: () => void;
}) {
  const textId = useId();
  const buttons = step.type === "message" ? step.links.length : step.type === "question" ? step.options.length : 0;
  const limit = buttons > 0 ? MAX_TEXT_WITH_BUTTONS : MAX_TEXT;
  const target = (value: string | null, label: string, apply: (next: string | null) => FlowStep) => (
    <NextSelect label={label} value={value} current={step.id} steps={steps} onChange={(next) => onLink(next, apply)} />
  );

  return (
    <li className="panel space-y-4 rounded-xl p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium">
          <span className="text-muted ui-tabular">{index + 1}.</span> {TYPE_NAMES[step.type]}
        </h2>
        {onRemove && <button type="button" className="ui-button ui-button-danger" onClick={onRemove} aria-label={`Quitar el paso ${index + 1}`}>Quitar paso</button>}
      </div>
      {unreachable && <p className="text-xs text-warning">Ningún botón ni mensaje lleva a este paso, así que no le llega a nadie.</p>}

      <div className="flex flex-col gap-2">
        <label htmlFor={textId} className="ui-label">
          {step.type === "handoff" ? "Mensaje antes de pasártela, si quieres" : step.type === "question" ? "Qué le preguntas" : "Qué le escribes"}
        </label>
        <textarea id={textId} className="ui-field min-h-24 field-sizing-content" rows={3} maxLength={limit} value={step.text} onChange={(e) => onChange({ ...step, text: e.target.value })} />
        <p className="flex justify-between gap-3 text-xs text-muted">
          <span>{"{username}"} pone su nombre de usuario</span>
          <span className="ui-tabular">{step.text.length}/{limit}</span>
        </p>
      </div>

      {step.type === "message" && (
        <>
          {step.links.map((item, i) => {
            const set = (part: Partial<typeof item>) =>
              onChange({ ...step, links: step.links.map((other, j) => (j === i ? { ...other, ...part } : other)) });
            return (
              <div key={i} className="grid items-end gap-3 rounded-lg border border-border p-3 sm:grid-cols-[180px_minmax(0,1fr)_auto] sm:border-0 sm:p-0">
                <label className="flex flex-col gap-2">
                  <span className="ui-label">Botón</span>
                  <input className="ui-field" maxLength={MAX_BUTTON_TITLE} value={item.title} onChange={(e) => set({ title: e.target.value })} />
                </label>
                <label className="flex min-w-0 flex-col gap-2">
                  <span className="ui-label">Enlace</span>
                  <input className="ui-field" type="url" placeholder="https://" value={item.url} onChange={(e) => set({ url: e.target.value })} />
                </label>
                <button type="button" className="ui-button" onClick={() => onChange({ ...step, links: step.links.filter((_, j) => j !== i) })} aria-label={`Quitar el botón ${item.title || i + 1}`}>Quitar botón</button>
              </div>
            );
          })}
          {step.links.length < MAX_OPTIONS && (
            <button type="button" className="ui-button" onClick={() => onChange({ ...step, links: [...step.links, { title: "", url: "" }] })}>Añadir botón con enlace</button>
          )}
          {target(step.next, "Después", (next) => ({ ...step, next }))}
        </>
      )}

      {step.type === "question" && (
        <>
          {step.options.map((option, i) => {
            const set = (part: Partial<typeof option>): FlowStep => ({
              ...step,
              options: step.options.map((other, j) => (j === i ? { ...other, ...part } : other)),
            });
            return (
              <div key={i} className="grid items-end gap-3 rounded-lg border border-border p-3 sm:grid-cols-[180px_minmax(0,1fr)_auto] sm:border-0 sm:p-0">
                <label className="flex flex-col gap-2">
                  <span className="ui-label">Botón</span>
                  <input className="ui-field" maxLength={MAX_BUTTON_TITLE} value={option.title} onChange={(e) => onChange(set({ title: e.target.value }))} />
                </label>
                {target(option.next, "Si lo pulsa", (next) => set({ next }))}
                <button type="button" className="ui-button" onClick={() => onChange({ ...step, options: step.options.filter((_, j) => j !== i) })} aria-label={`Quitar el botón ${option.title || i + 1}`}>Quitar botón</button>
              </div>
            );
          })}
          {step.options.length < MAX_OPTIONS && (
            <button type="button" className="ui-button" onClick={() => onChange({ ...step, options: [...step.options, { title: "", next: null }] })}>Añadir botón</button>
          )}
          <div className="grid items-start gap-3 sm:grid-cols-2">
            {target(step.next, step.options.length ? "Si escribe otra cosa" : "Cuando conteste", (next) => ({ ...step, next }))}
            <label className="flex flex-col gap-2">
              <span className="ui-label">Guardar la respuesta como</span>
              <input className="ui-field" maxLength={40} placeholder="Qué busca" value={step.saveAs} onChange={(e) => onChange({ ...step, saveAs: e.target.value })} />
              <span className="text-xs text-muted">Lo verás junto a cada persona</span>
            </label>
          </div>
        </>
      )}

      {step.type === "handoff" && (
        <p className="text-xs text-muted">Te avisamos en Slack con lo que ha contestado, y las conversaciones automáticas se callan 24 horas con esa persona.</p>
      )}
    </li>
  );
}

function NextSelect({
  label,
  value,
  current,
  steps,
  onChange,
}: {
  label: string;
  value: string | null;
  current: string;
  steps: FlowStep[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-2">
      <span className="ui-label">{label}</span>
      <select className="ui-field min-w-0" value={value ?? ""} onChange={(event) => onChange(event.target.value)}>
        <option value="">Terminar aquí</option>
        {steps.map((step, index) =>
          step.id === current ? null : (
            <option key={step.id} value={step.id}>
              {`Paso ${index + 1}: ${TYPE_NAMES[step.type]}`}
            </option>
          )
        )}
        {steps.length < MAX_STEPS && (
          <optgroup label="Crear un paso nuevo">
            <option value="new:message">Mensaje nuevo</option>
            <option value="new:question">Pregunta nueva</option>
            <option value="new:handoff">Contesto yo</option>
          </optgroup>
        )}
      </select>
    </label>
  );
}
