"use client";

/** The forms of the conversation editor: how it starts and what each box does. */
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import AccountSelect, { type AccountOption } from "@/components/account-select";
import AudioField from "@/components/audio-field";
import type { FlowDraft } from "@/components/flow-editor";
import KeywordInput from "@/components/keyword-input";
import {
  MAX_ASK,
  MAX_BUTTON_TITLE,
  MAX_EXITS,
  MAX_OPTIONS,
  MAX_STEPS,
  MAX_TEXT,
  MAX_TEXT_WITH_BUTTONS,
  MAX_TRANSCRIPT,
  NUDGE_WAITS,
  audioOf,
  findStep,
  type AiStep,
  type FlowStep,
  type Nudge,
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
          ["RESOURCE", "Comenta un reel y recibe el recurso"],
          ["STORY", "Contesta a una historia"],
          ["FOLLOW", "Empieza a seguirme"],
        ] as const).map(([value, title]) => (
          <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-4 py-2 text-sm font-medium ${draft.trigger === value ? "border-accent bg-accent/5" : "border-border"}`}>
            <input type="radio" name="trigger" className="accent-[var(--ui-accent)]" checked={draft.trigger === value} onChange={() => onChange({ trigger: value, matchAll: value === "RESOURCE" })} />
            {title}
          </label>
        ))}
      </fieldset>
      {draft.trigger === "RESOURCE" && <ResourceStart draft={draft} onChange={onChange} />}
      {draft.trigger === "STORY" && (
        <>
          <Either
            legend="Con qué respuesta"
            options={["Solo si pone una palabra", "Cualquier respuesta escrita"]}
            second={draft.matchAll}
            onChange={(matchAll) => onChange({ matchAll })}
          />
          {draft.matchAll && <p className="text-xs text-muted">Una vez cada 30 días por persona. Si solo manda emojis o una reacción, no se le escribe.</p>}
        </>
      )}
      {(draft.trigger === "KEYWORD" || (draft.trigger === "STORY" && !draft.matchAll)) && (
        <div className="space-y-2">
          <span className="ui-label">Qué palabra</span>
          <KeywordInput keywords={draft.keywords} onChange={(keywords) => onChange({ keywords })} />
        </div>
      )}
      {draft.trigger === "FOLLOW" && (
        <p className="text-xs text-muted">Instagram solo deja escribir a quien te haya escrito o pulsado un botón en las últimas 24 horas. A los demás seguidores nuevos no les llega.</p>
      )}
    </div>
  );
}

type StartProps = { draft: FlowDraft; onChange: (part: Partial<FlowDraft>) => void };

function Either({ legend, options, second, onChange }: { legend: string; options: [string, string]; second: boolean; onChange: (second: boolean) => void }) {
  const name = useId();
  return (
    <fieldset className="space-y-1">
      <legend className="ui-label">{legend}</legend>
      {options.map((title, index) => (
        <label key={title} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="radio" name={name} className="accent-[var(--ui-accent)]" checked={second === (index === 1)} onChange={() => onChange(index === 1)} />
          {title}
        </label>
      ))}
    </fieldset>
  );
}

const WAITS = [
  [0, "Al momento"],
  [2, "2 minutos"],
  [5, "5 minutos"],
  [15, "15 minutos"],
  [60, "1 hora"],
  [180, "3 horas"],
  [720, "12 horas"],
] as const;

function ResourceStart({ draft, onChange }: StartProps) {
  return (
    <>
      <p className="text-xs text-muted">La persona comenta, pulsa el botón, recibe el recurso y entonces empieza esta conversación. No tienes que tocar tus campañas.</p>
      <Either
        legend="Después de qué campañas"
        options={["Solo las que elija", "Todas, también las nuevas"]}
        second={draft.matchAll}
        onChange={(matchAll) => onChange({ matchAll })}
      />
      {!draft.matchAll && draft.instagramAccountId && <CampaignPicker key={draft.instagramAccountId} draft={draft} onChange={onChange} />}
      <label className="flex flex-col gap-2">
        <span className="ui-label">Cuánto espera después del recurso</span>
        <select className="ui-field" value={draft.startDelayMinutes} onChange={(event) => onChange({ startDelayMinutes: Number(event.target.value) })}>
          {WAITS.map(([minutes, title]) => <option key={minutes} value={minutes}>{title}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted">Si la campaña tiene un mensaje de después, esta conversación lo sustituye. A cada persona le llega una vez cada 30 días como mucho.</p>
    </>
  );
}

interface Campaign {
  id: string;
  name: string;
  keywords: string[];
  isActive: boolean;
  canTalk: boolean;
}

function CampaignPicker({ draft, onChange }: StartProps) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [failed, setFailed] = useState(false);
  const account = draft.instagramAccountId;
  useEffect(() => {
    fetch(`/api/flows/campaigns?account=${encodeURIComponent(account)}`)
      .then((response) => response.json())
      .then((payload) => (payload.success ? setCampaigns(payload.data) : setFailed(true)))
      .catch(() => setFailed(true));
  }, [account]);
  if (failed) return <p role="alert" className="text-sm text-error">No se han podido cargar tus campañas. Recarga la página.</p>;
  if (!campaigns) return <p className="text-sm text-muted">Cargando tus campañas…</p>;
  const chosen = new Set(draft.campaignIds);
  const shown = campaigns.filter((campaign) => campaign.isActive || chosen.has(campaign.id));
  if (shown.length === 0) return <p className="text-sm text-muted">No tienes ninguna campaña activa en esta cuenta.</p>;
  const usable = shown.filter((campaign) => campaign.canTalk || chosen.has(campaign.id));
  const others = shown.filter((campaign) => !usable.includes(campaign));
  return (
    <div className="space-y-3">
      {usable.length > 0 && (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border" aria-label="Campañas">
          {usable.map((campaign) => (
            <li key={campaign.id}>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 accent-[var(--ui-accent)]"
                  checked={chosen.has(campaign.id)}
                  onChange={(event) =>
                    onChange({
                      campaignIds: event.target.checked
                        ? [...draft.campaignIds, campaign.id]
                        : draft.campaignIds.filter((id) => id !== campaign.id),
                    })
                  }
                />
                <span className="min-w-0 break-words">
                  {campaign.name}
                  <span className="block text-xs text-muted">
                    {!campaign.canTalk ? "Ya no puede: le falta el botón de entrada" : !campaign.isActive ? "Apagada" : campaign.keywords.length > 0 ? `Palabra: ${campaign.keywords.join(", ")}` : "Cualquier palabra"}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <details className="text-xs text-muted">
          <summary className="min-h-9 cursor-pointer py-2">{others.length === 1 ? "Hay 1 campaña que no vale" : `Hay ${others.length} campañas que no valen`}. ¿Por qué?</summary>
          <p>Mandan el enlace directo, y ahí Instagram no deja escribir nada más. Ponles un primer mensaje con botón y saldrán en la lista.</p>
          <p className="mt-2 break-words">{others.map((campaign) => campaign.name).join(", ")}</p>
        </details>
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

const NUDGE_EXAMPLE = "Oye {username}, te quedaste a medias. Si quieres seguimos, y si ahora no te viene bien no pasa nada";

function NudgeField({ nudge, onChange }: { nudge: Nudge | undefined; onChange: (nudge: Nudge | undefined) => void }) {
  return (
    <div className="space-y-3">
      <label className="flex flex-col gap-2">
        <span className="ui-label">Si deja de contestar</span>
        <select
          className="ui-field"
          value={nudge?.after ?? 0}
          onChange={(event) => {
            const after = NUDGE_WAITS.find((minutes) => minutes === Number(event.target.value));
            onChange(after && { after, text: nudge?.text ?? NUDGE_EXAMPLE });
          }}
        >
          <option value={0}>No hacer nada</option>
          <option value={NUDGE_WAITS[0]}>Recordárselo a las 3 horas</option>
          <option value={NUDGE_WAITS[1]}>Recordárselo al día siguiente</option>
        </select>
      </label>
      {nudge && (
        <label className="flex flex-col gap-2">
          <span className="ui-label">Qué le escribe</span>
          <textarea className="ui-field field-sizing-content" rows={2} maxLength={MAX_TEXT} value={nudge.text} onChange={(event) => onChange({ ...nudge, text: event.target.value })} />
          <span className="text-xs text-muted">Una sola vez por conversación y nunca de noche.</span>
        </label>
      )}
    </div>
  );
}

const ASK_IDEAS = ["A qué se dedica", "Qué quiere conseguir", "Qué ha probado ya", "Cuántos son en el equipo"];

function AskField({ step, onChange }: { step: AiStep; onChange: (step: AiStep) => void }) {
  const [text, setText] = useState("");
  const full = step.ask.length >= MAX_ASK;
  const add = (name: string) => {
    const clean = name.trim();
    setText("");
    if (!clean || full || step.ask.some((other) => other.toLowerCase() === clean.toLowerCase())) return;
    const ask = [...step.ask, clean];
    // One question at a time: it needs a message for each and some to spare.
    onChange({ ...step, ask, maxMessages: Math.min(15, Math.max(step.maxMessages, ask.length + 3)) });
  };
  const chip = "min-h-11 rounded-full px-4 text-left text-sm";
  return (
    <div className="space-y-3">
      <h3 className="ui-label">Datos que tiene que averiguar (opcional)</h3>
      {step.ask.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {step.ask.map((name) => (
            <li key={name}>
              <button type="button" className={`${chip} bg-accent/10 font-medium text-accent hover:bg-accent/20`} aria-label={`Quitar ${name}`} onClick={() => onChange({ ...step, ask: step.ask.filter((other) => other !== name) })}>{name} <span aria-hidden="true">✕</span></button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <>
          <div className="flex flex-wrap gap-2">
            {ASK_IDEAS.filter((name) => !step.ask.includes(name)).map((name) => (
              <button key={name} type="button" className={`${chip} border border-dashed border-[var(--ui-faint)] hover:bg-surface-hover`} onClick={() => add(name)}><span aria-hidden="true">+</span> {name}</button>
            ))}
          </div>
          <div className="flex gap-2">
            <input className="ui-field" aria-label="Otro dato que averiguar" placeholder="Otro dato" maxLength={40} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(text); } }} />
            <button type="button" className="ui-button shrink-0" disabled={!text.trim()} onClick={() => add(text)}>Añadir</button>
          </div>
        </>
      )}
      <p className="text-xs text-muted">Los pregunta de uno en uno, como en una charla, y los guarda en la ficha de la persona. Si ya los sabe, no los vuelve a preguntar.</p>
    </div>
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
      <AskField step={step} onChange={onChange} />
      <div className="space-y-3">
        <h3 className="ui-label">Caminos por los que puede seguir</h3>
        {step.options.map((option, index) => (
          <div key={index} className="space-y-3 rounded-lg border border-border p-3">
            <label className="flex flex-col gap-2">
              <span className="ui-label">La elige cuando…</span>
              <textarea className="ui-field field-sizing-content" rows={2} maxLength={120} placeholder="Tiene una empresa y quiere que se lo montemos" value={option.title} onChange={(event) => set(index, event.target.value.replace(/\n/g, " "))} />
            </label>
            <NextSelect label="Entonces" value={option.next ?? "end"} current={step.id} steps={steps} onChoose={(choice) => onChoose(`b${index}`, choice)} />
            <button type="button" className="ui-button w-full" aria-label={`Quitar el camino ${option.title || index + 1}`} onClick={() => onChange({ ...step, options: step.options.filter((_, i) => i !== index) })}>Quitar camino</button>
          </div>
        ))}
        {step.options.length < MAX_EXITS && (
          <button type="button" className="ui-button w-full" onClick={() => onChange({ ...step, options: [...step.options, { title: "", next: null }] })}>Añadir camino</button>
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
      <NudgeField nudge={step.nudge} onChange={(nudge) => onChange({ ...step, nudge })} />
    </>
  );
}

function MessageForm({ step, steps, onChange, onChoose }: StepFormProps<Exclude<FlowStep, AiStep>>) {
  const textId = useId();
  const buttons = readButtons(step);
  const limit = buttons.length > 0 ? MAX_TEXT_WITH_BUTTONS : MAX_TEXT;
  const answers = hasAnswers(step);
  const waits = step.type === "question";
  const audio = audioOf(step);

  return (
    <>
      {audio && step.type !== "handoff" && <AudioField audio={audio} onChange={(recorded) => onChange({ ...step, audio: recorded })} />}
      {step.type === "handoff" && (
        <p className="text-sm text-muted">A partir de aquí no se le envía nada automático. Te llega un aviso a Slack para que sigas tú desde Instagram.</p>
      )}
      <div className="flex flex-col gap-2">
        <label htmlFor={textId} className="ui-label">
          {step.type === "handoff" ? "Último mensaje automático (opcional)" : audio ? "Qué dices en el audio (opcional)" : "Qué le escribes"}
        </label>
        <textarea id={textId} className="ui-field min-h-24 field-sizing-content" rows={3} maxLength={audio ? MAX_TRANSCRIPT : limit} value={step.text} onChange={(event) => onChange({ ...step, text: event.target.value })} />
        {audio ? (
          <p className="text-xs text-muted">La persona no lo ve. Es para que tú sepas qué audio es y para que la IA sepa qué has dicho.</p>
        ) : (
          <p className="flex justify-between gap-3 text-xs text-muted">
            <span>Escribe {"{username}"} donde quieras que salga su usuario</span>
            <span className="ui-tabular">{step.text.length}/{limit}</span>
          </p>
        )}
      </div>

      {step.type !== "handoff" && (
        <>
          {!audio && <div className="space-y-3">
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
          </div>}

          <NextSelect
            label={answers ? "Si escribe otra cosa" : waits ? "Cuando conteste" : audio ? "Después de este audio" : "Después de este mensaje"}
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
            <>
              <label className="flex flex-col gap-2">
                <span className="ui-label">Apuntar lo que conteste como (opcional)</span>
                <input className="ui-field" maxLength={40} placeholder="Qué busca" value={step.saveAs} onChange={(event) => onChange({ ...step, saveAs: event.target.value })} />
              </label>
              <NudgeField nudge={step.nudge} onChange={(nudge) => onChange({ ...step, nudge })} />
            </>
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
            picked === "message" || picked === "audio" || picked === "ai" || picked === "handoff" || picked === "link" || picked === "end"
              ? { do: picked }
              : { do: "go", to: picked.slice(3) }
          );
        }}
      >
        <option value="end">{endLabel}</option>
        {steps.length < MAX_STEPS && <option value="message">Mandar un mensaje nuevo</option>}
        {steps.length < MAX_STEPS && <option value="audio">Mandar un audio mío</option>}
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
