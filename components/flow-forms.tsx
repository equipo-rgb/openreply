"use client";

/** The forms of the conversation editor: how it starts and what each box does. */
import Link from "next/link";
import { useId } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import type { FlowDraft } from "@/components/flow-editor";
import KeywordInput from "@/components/keyword-input";
import {
  MAX_BUTTON_TITLE,
  MAX_EXITS,
  MAX_OPTIONS,
  MAX_STEPS,
  MAX_TEXT,
  MAX_TEXT_WITH_BUTTONS,
  findStep,
  type AiStep,
  type FlowStep,
} from "@/lib/flows/definition";
import {
  hasAnswers,
  readButtons,
  setWaits,
  stepName,
  writeButtons,
  type Choice,
  type Output,
} from "@/lib/flows/edit";

/** "Mensaje 2: Genial, aquí lo…", to tell boxes apart in a list. */
export function describeStep(steps: FlowStep[], step: FlowStep) {
  const name = stepName(steps, step.id);
  const text = step.text.trim().replaceAll("{username}", "(su usuario)");
  if (step.type === "handoff" || !text) return name;
  return `${name}: ${text.length > 32 ? `${text.slice(0, 32)}…` : text}`;
}

export function StartForm({
  draft,
  accounts,
  onChange,
}: {
  draft: FlowDraft;
  accounts?: AccountOption[];
  onChange: (part: Partial<FlowDraft>) => void;
}) {
  return (
    <div className="space-y-5">
      {accounts && accounts.length > 1 && (
        <AccountSelect accounts={accounts} includeAll={false} value={draft.instagramAccountId} onChange={(id) => onChange({ instagramAccountId: id })} />
      )}
      <fieldset className="grid gap-2">
        <legend className="ui-label mb-2">Cuando alguien…</legend>
        {([
          ["KEYWORD", "Me escribe una palabra"],
          ["FOLLOW", "Empieza a seguirme"],
        ] as const).map(([value, title]) => (
          <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-4 py-2 text-sm font-medium ${draft.trigger === value ? "border-accent bg-accent/5" : "border-border"}`}>
            <input type="radio" name="trigger" className="accent-[var(--ui-accent)]" checked={draft.trigger === value} onChange={() => onChange({ trigger: value })} />
            {title}
          </label>
        ))}
      </fieldset>
      {draft.trigger === "KEYWORD" ? (
        <div className="space-y-2">
          <span className="ui-label">Qué palabra</span>
          <KeywordInput keywords={draft.keywords} onChange={(keywords) => onChange({ keywords })} />
        </div>
      ) : (
        <p className="text-xs text-muted">Instagram solo deja escribir a quien te haya escrito o pulsado un botón en las últimas 24 horas. A los demás seguidores nuevos no les llega.</p>
      )}
    </div>
  );
}

interface StepFormProps<Step extends FlowStep> {
  step: Step;
  steps: FlowStep[];
  /** Tags already in use, to offer them. */
  tags: string[];
  onChange: (step: FlowStep) => void;
  onChoose: (output: Output, choice: Choice) => void;
  onRemove?: () => void;
}

export function StepForm({ step, ...props }: StepFormProps<FlowStep>) {
  return (
    <div className="space-y-5">
      {step.type === "ai" ? <AiForm step={step} {...props} /> : <MessageForm step={step} {...props} />}
      <TagField step={step} tags={props.tags} onChange={props.onChange} />
      {props.onRemove && <button type="button" className="ui-button ui-button-danger w-full" onClick={props.onRemove}>Borrar esta caja</button>}
    </div>
  );
}

function TagField({ step, tags, onChange }: Pick<StepFormProps<FlowStep>, "step" | "tags" | "onChange">) {
  const listId = useId();
  return (
    <label className="flex flex-col gap-2">
      <span className="ui-label">Poner esta etiqueta a quien llegue aquí (opcional)</span>
      <input className="ui-field" list={listId} maxLength={30} placeholder="Tiene empresa" value={step.tag ?? ""} onChange={(event) => onChange({ ...step, tag: event.target.value || undefined })} />
      <datalist id={listId}>{tags.map((tag) => <option key={tag} value={tag} />)}</datalist>
    </label>
  );
}

function AiForm({ step, steps, onChange, onChoose }: StepFormProps<AiStep>) {
  const goalId = useId();
  const set = (index: number, title: string) =>
    onChange({ ...step, options: step.options.map((other, i) => (i === index ? { ...other, title } : other)) });
  return (
    <>
      <p className="text-sm text-muted">La IA habla con la persona hasta saber por dónde llevarla. Lo que sabe de ti se lo cuentas en la <Link className="font-medium text-accent underline" href="/ai" target="_blank">página IA</Link>.</p>
      <div className="flex flex-col gap-2">
        <label htmlFor={goalId} className="ui-label">Qué tiene que conseguir</label>
        <textarea id={goalId} className="ui-field min-h-28 field-sizing-content" rows={4} maxLength={1500} placeholder="Averigua si quiere aprender por su cuenta o si tiene una empresa, y qué quiere automatizar." value={step.text} onChange={(event) => onChange({ ...step, text: event.target.value })} />
        <p className="text-xs text-muted">Esto solo lo lee la IA. La persona no lo ve.</p>
      </div>
      <div className="space-y-3">
        <h3 className="ui-label">Salidas: por dónde puede seguir</h3>
        {step.options.map((option, index) => (
          <div key={index} className="space-y-3 rounded-lg border border-border p-3">
            <label className="flex flex-col gap-2">
              <span className="ui-label">La elige cuando…</span>
              <textarea className="ui-field field-sizing-content" rows={2} maxLength={120} placeholder="Tiene una empresa y quiere que se lo montemos" value={option.title} onChange={(event) => set(index, event.target.value.replace(/\n/g, " "))} />
            </label>
            <NextSelect label="Entonces" value={option.next ?? "end"} current={step.id} steps={steps} onChoose={(choice) => onChoose(`b${index}`, choice)} />
            <button type="button" className="ui-button w-full" aria-label={`Quitar la salida ${option.title || index + 1}`} onClick={() => onChange({ ...step, options: step.options.filter((_, i) => i !== index) })}>Quitar salida</button>
          </div>
        ))}
        {step.options.length < MAX_EXITS && (
          <button type="button" className="ui-button w-full" onClick={() => onChange({ ...step, options: [...step.options, { title: "", next: null }] })}>Añadir salida</button>
        )}
      </div>
      <label className="flex flex-col gap-2">
        <span className="ui-label">Mensajes que puede escribir como mucho</span>
        <select className="ui-field" value={step.maxMessages} onChange={(event) => onChange({ ...step, maxMessages: Number(event.target.value) })}>
          {Array.from({ length: 15 }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
        </select>
      </label>
      <NextSelect
        label="Si no lo consigue con esos mensajes"
        value={step.next ?? "end"}
        current={step.id}
        steps={steps}
        endLabel="Te toca a ti, sin decirle nada"
        onChoose={(choice) => onChoose("next", choice)}
      />
    </>
  );
}

function MessageForm({ step, steps, onChange, onChoose }: StepFormProps<Exclude<FlowStep, AiStep>>) {
  const textId = useId();
  const buttons = readButtons(step);
  const limit = buttons.length > 0 ? MAX_TEXT_WITH_BUTTONS : MAX_TEXT;
  const answers = hasAnswers(step);
  const waits = step.type === "question";

  return (
    <>
      {step.type === "handoff" && (
        <p className="text-sm text-muted">El bot deja de escribir a esa persona y te llega un aviso a Slack para que sigas tú desde Instagram.</p>
      )}
      <div className="flex flex-col gap-2">
        <label htmlFor={textId} className="ui-label">
          {step.type === "handoff" ? "Último mensaje del bot (opcional)" : "Qué le escribes"}
        </label>
        <textarea id={textId} className="ui-field min-h-24 field-sizing-content" rows={3} maxLength={limit} value={step.text} onChange={(event) => onChange({ ...step, text: event.target.value })} />
        <p className="flex justify-between gap-3 text-xs text-muted">
          <span>{"{username}"} se cambia por su usuario</span>
          <span className="ui-tabular">{step.text.length}/{limit}</span>
        </p>
      </div>

      {step.type !== "handoff" && (
        <>
          <div className="space-y-3">
            {buttons.length > 0 && <h3 className="ui-label">Botones</h3>}
            {buttons.map((button, index) => {
              const set = (part: Partial<typeof button>) =>
                onChange(writeButtons(step, buttons.map((other, i) => (i === index ? { ...other, ...part } : other))));
              return (
                <div key={index} className="space-y-3 rounded-lg border border-border p-3">
                  <div className="flex items-center gap-2">
                    <input className="ui-field" aria-label={`Nombre del botón ${index + 1}`} placeholder="Nombre del botón" maxLength={MAX_BUTTON_TITLE} value={button.title} onChange={(event) => set({ title: event.target.value })} />
                    <button type="button" className="ui-button shrink-0" onClick={() => onChange(writeButtons(step, buttons.filter((_, i) => i !== index)))} aria-label={`Quitar el botón ${button.title || index + 1}`}>Quitar</button>
                  </div>
                  <NextSelect
                    label="Al pulsarlo"
                    value={button.url === undefined ? (button.next ?? "end") : "link"}
                    current={step.id}
                    steps={steps}
                    canLink
                    onChoose={(choice) => onChoose(`b${index}`, choice)}
                  />
                  {button.url !== undefined && (
                    <input className="ui-field" type="url" aria-label={`Enlace del botón ${index + 1}`} placeholder="https://" value={button.url} onChange={(event) => set({ url: event.target.value })} />
                  )}
                </div>
              );
            })}
            {buttons.length < MAX_OPTIONS && (
              <button type="button" className="ui-button w-full" onClick={() => onChange(writeButtons(step, [...buttons, { title: "", next: null }]))}>Añadir botón</button>
            )}
          </div>

          <NextSelect
            label={answers ? "Si escribe otra cosa" : waits ? "Cuando conteste" : "Después de este mensaje"}
            value={step.next ?? "end"}
            current={step.id}
            steps={steps}
            onChoose={(choice) => onChoose("next", choice)}
          />
          {!answers && (step.next !== null || waits) && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <input type="checkbox" className="accent-[var(--ui-accent)]" checked={waits} onChange={(event) => onChange(setWaits(step, event.target.checked))} />
              Esperar a que conteste antes de seguir
            </label>
          )}
          {waits && (
            <label className="flex flex-col gap-2">
              <span className="ui-label">Apuntar lo que conteste como (opcional)</span>
              <input className="ui-field" maxLength={40} placeholder="Qué busca" value={step.saveAs} onChange={(event) => onChange({ ...step, saveAs: event.target.value })} />
            </label>
          )}
        </>
      )}
    </>
  );
}

function NextSelect({
  label,
  value,
  current,
  steps,
  canLink,
  endLabel = "No pasa nada más",
  onChoose,
}: {
  label: string;
  value: string;
  current: string;
  steps: FlowStep[];
  canLink?: boolean;
  endLabel?: string;
  onChoose: (choice: Choice) => void;
}) {
  const handoff = steps.find((step) => step.type === "handoff");
  const others = steps.filter((step) => step.type !== "handoff" && step.id !== current);
  const selected = value === handoff?.id ? "handoff" : value === "end" || value === "link" ? value : `go:${value}`;
  return (
    <label className="flex min-w-0 flex-col gap-2">
      <span className="ui-label">{label}</span>
      <select
        className="ui-field min-w-0"
        value={selected}
        onChange={(event) => {
          const picked = event.target.value;
          onChoose(
            picked === "message" || picked === "ai" || picked === "handoff" || picked === "link" || picked === "end"
              ? { do: picked }
              : { do: "go", to: picked.slice(3) }
          );
        }}
      >
        <option value="end">{endLabel}</option>
        {steps.length < MAX_STEPS && <option value="message">Mandar un mensaje nuevo</option>}
        {steps.length < MAX_STEPS && findStep(steps, current)?.type !== "ai" && <option value="ai">Que conteste la IA</option>}
        {canLink && <option value="link">Abrir un enlace</option>}
        {(handoff || steps.length < MAX_STEPS) && <option value="handoff">Te toca a ti (aviso a Slack)</option>}
        {others.length > 0 && (
          <optgroup label="Ir a un mensaje que ya tienes">
            {others.map((step) => <option key={step.id} value={`go:${step.id}`}>{describeStep(steps, step)}</option>)}
          </optgroup>
        )}
      </select>
    </label>
  );
}
