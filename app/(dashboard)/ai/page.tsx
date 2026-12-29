"use client";

/** What the AI knows, how far it can go and the answers it wants to give. */
import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import AiQuestions from "@/components/ai-questions";
import AiReader, { ReaderNotice } from "@/components/ai-reader";
import type { Question } from "@/lib/ai/questions";
import type { AiSettingsInput, ModelId } from "@/lib/ai/settings";
import type { Line } from "@/lib/ai/think";

interface AccountAi {
  account: { id: string; username: string };
  settings: AiSettingsInput;
  connected: boolean;
  identity: { issuer: string; subject: string; audience: string };
  spentCents: number;
  reader: { connected: boolean; reads: number; settled: number; spentCents: number };
  missing: string | null;
}
interface Pending {
  id: string;
  accountId: string;
  accountName: string;
  personId: string;
  personName: string | null;
  flow: string;
  reply: string;
  exit: string | null;
  reason: string | null;
  warning: string | null;
  conversation: Line[];
}

const MODEL_NAMES: Array<[ModelId, string]> = [
  ["claude-haiku-5-5", "Barato (Haiku 5.5)"],
  ["claude-sonnet-5-6", "Recomendado (Sonnet 5.6)"],
  ["claude-opus-5-6", "Más listo y más caro (Opus 5.6)"],
];
const dollars = (cents: number) =>
  cents > 0 && cents < 1 ? "menos de 0,01 $" : `${(cents / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

export default function AiPage() {
  const [accounts, setAccounts] = useState<AccountAi[] | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [chosen, setChosen] = useState("");
  const [tab, setTab] = useState<"approve" | "questions" | "setup" | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  /** What has been written and not saved yet, account by account. */
  const [edits, setEdits] = useState<Record<string, Partial<AiSettingsInput>>>({});
  const [error, setError] = useState<string | null>(null);

  const loadPending = useCallback(async () => {
    const read = async (url: string) => (await fetch(url, { cache: "no-store" })).json();
    const [turns, asked] = await Promise.all([read("/api/ai/turns"), read("/api/ai/questions")]);
    if (turns.success) setPending(turns.data);
    if (asked.success) setQuestions(asked.data);
  }, []);
  const loadAccounts = useCallback(
    () =>
      fetch("/api/ai/settings", { cache: "no-store" })
        .then((response) => response.json())
        .then((payload) => {
          if (!payload.success) throw new Error(payload.error);
          setAccounts(payload.data);
        })
        .catch(() => setError("No se ha podido cargar la IA. Recarga la página.")),
    []
  );
  useEffect(() => {
    void loadAccounts();
    const look = () => void loadPending().catch(() => {});
    look();
    // New proposals show up on their own while the page is open.
    const timer = window.setInterval(look, 20_000);
    return () => window.clearInterval(timer);
  }, [loadPending, loadAccounts]);

  const current = accounts?.find((entry) => entry.account.id === chosen) ?? accounts?.[0];
  // Until someone picks one, it opens on whatever needs doing.
  const shown = tab ?? (pending.length > 0 ? "approve" : "setup");
  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted">
        La IA contesta en las conversaciones donde pongas la caja «Contesta la IA». Si lo activas en Configurar, también reenvía recursos a quien no le llegan.
      </p>
      <div className="grid grid-cols-3 border-b border-border sm:flex">
        {([
          ["approve", "Por aprobar", pending.length],
          ["questions", "No supo contestar", questions.length],
          ["setup", "Configurar", 0],
        ] as const).map(([id, title, count]) => (
          <button
            key={id}
            type="button"
            aria-pressed={shown === id}
            onClick={() => setTab(id)}
            className={`min-h-11 border-b-2 px-2 py-2 text-sm leading-tight sm:px-4 ${shown === id ? "border-accent font-medium" : "border-transparent text-muted hover:text-foreground"}`}
          >
            {title}{count > 0 && ` (${count})`}
          </button>
        ))}
      </div>
      <Suspense><ReaderNotice /></Suspense>
      {error && <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-4 text-sm">{error}</p>}

      {shown === "approve" && (
        <section aria-label="Por aprobar" className="space-y-3">
          <p className="text-sm">{pending.length > 0 ? "Esto es lo que quiere contestar. No sale nada hasta que le des a Enviar." : "No hay nada esperando. Cuando la IA quiera contestar algo y necesite tu visto bueno, aparecerá aquí."}</p>
          {pending.map((turn) => (
            <PendingCard key={turn.id} turn={turn} onDone={() => { setTab("approve"); setPending((list) => list.filter((other) => other.id !== turn.id)); }} />
          ))}
        </section>
      )}

      {shown === "questions" && (
        <AiQuestions
          questions={questions}
          severalAccounts={(accounts?.length ?? 0) > 1}
          onDone={(done, added) => {
            setTab("questions");
            setQuestions((list) => list.filter((other) => other.key !== done.key));
            if (!added) return;
            // Saving the form later must not undo what it has just learned.
            setEdits((all) => {
              const mine = all[done.accountId];
              return mine?.faq === undefined ? all : { ...all, [done.accountId]: { ...mine, faq: `${mine.faq}\n${added}` } };
            });
            void loadAccounts();
          }}
        />
      )}

      {shown === "setup" && !accounts && !error && <div className="panel h-96 rounded-xl" aria-label="Cargando" />}
      {shown === "setup" && accounts && accounts.length > 1 && (
        <label className="flex flex-col gap-2 sm:w-64">
          <span className="ui-label">Cuenta de Instagram</span>
          <select className="ui-field" value={current?.account.id} onChange={(event) => setChosen(event.target.value)}>
            {accounts.map(({ account }) => <option key={account.id} value={account.id}>@{account.username}</option>)}
          </select>
        </label>
      )}
      {accounts?.length === 0 && <p className="panel rounded-xl p-5 text-sm">Conecta antes una cuenta de Instagram en Ajustes.</p>}
      {current && (
        // Hidden, not removed: looking at the other tab must not lose what was being written.
        <div hidden={shown !== "setup"}>
          <AccountForm
            key={current.account.id}
            data={current}
            edits={edits[current.account.id] ?? {}}
            onReader={() => void loadAccounts()}
            onEdits={(part) => setEdits((all) => ({ ...all, [current.account.id]: { ...all[current.account.id], ...part } }))}
            onSaved={(updated, stored) => {
              setAccounts((list) => list?.map((other) => (other.account.id === updated.account.id ? updated : other)) ?? null);
              // What was typed while it was being saved is still to be saved.
              setEdits((all) => ({
                ...all,
                [updated.account.id]: Object.fromEntries(
                  Object.entries(all[updated.account.id] ?? {}).filter(([name, value]) => stored[name as keyof AiSettingsInput] !== value)
                ),
              }));
            }}
          />
        </div>
      )}
    </div>
  );
}

function PendingCard({ turn, onDone }: { turn: Pending; onDone: () => void }) {
  const [reply, setReply] = useState(turn.reply);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(body: { do: "send"; reply: string } | { do: "person" | "silence" }) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/ai/turns/${turn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (payload.success) return onDone();
      setError(payload.error);
    } catch {
      setError("No se ha podido mandar. Vuelve a intentarlo.");
    }
    setBusy(false);
  }

  return (
    <article className="panel space-y-4 rounded-xl p-5">
      <p className="text-sm">
        <Link className="font-medium text-accent underline" href={`/contacts/${turn.accountId}/${turn.personId}`}>{turn.personName ? `@${turn.personName}` : "Sin nombre visible"}</Link>
        <span className="text-muted"> en «{turn.flow}» de @{turn.accountName}</span>
      </p>
      <div className="flex flex-col gap-2">
        {turn.conversation.map((line, index) => (
          <p key={index} className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2 text-sm ${line.from === "person" ? "self-start bg-surface-hover" : "self-end bg-accent/15"}`}>{line.text}</p>
        ))}
      </div>
      <label className="flex flex-col gap-2">
        <span className="ui-label">Respuesta que propone, la puedes cambiar</span>
        <textarea className="ui-field field-sizing-content" rows={2} maxLength={1000} value={reply} onChange={(event) => setReply(event.target.value)} />
      </label>
      {turn.exit && <p className="text-sm">Después sigue por: <strong className="font-medium">{turn.exit}</strong></p>}
      {turn.warning && <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">{turn.warning}</p>}
      {turn.reason && <p className="text-xs text-muted">Por qué propone esto: {turn.reason}</p>}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <button type="button" className="ui-button ui-button-primary" disabled={busy || (!reply.trim() && !turn.exit)} onClick={() => void answer({ do: "send", reply })}>Enviar</button>
        <button type="button" className="ui-button" disabled={busy} onClick={() => void answer({ do: "person" })}>Le contesto a mano en Instagram</button>
        <button type="button" className="ui-button" disabled={busy} onClick={() => void answer({ do: "silence" })}>No contestar</button>
      </div>
    </article>
  );
}

function Copy({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="w-36 text-xs text-muted">{label}</span>
      <code className="min-w-0 flex-1 basis-48 select-all break-all rounded-lg bg-surface-hover px-3 py-2 text-xs">{value}</code>
      <button type="button" className="ui-button" aria-label={`Copiar ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true), () => {})}>{copied ? "Copiado" : "Copiar"}</button>
    </div>
  );
}

function TryResend({ account }: { account: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);

  async function tryOut() {
    setBusy(true);
    setAnswer(null);
    try {
      const response = await fetch("/api/ai/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, text }),
      });
      const payload = await response.json();
      setAnswer({ ok: payload.success, text: payload.success ? payload.data.result : payload.error });
    } catch {
      setAnswer({ ok: false, text: "No se ha podido probar. Vuelve a intentarlo." });
    }
    setBusy(false);
  }

  return (
    <form className="space-y-3 rounded-lg bg-surface-hover p-4" onSubmit={(event) => { event.preventDefault(); void tryOut(); }}>
      <label className="flex flex-col gap-2">
        <span className="ui-label">Pruébalo, no se manda nada</span>
        <input className="ui-field" maxLength={2000} placeholder="Comenté en el vídeo y no me llega nada" value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <button className="ui-button" disabled={busy || !text.trim()} aria-busy={busy}>{busy ? "Mirando…" : "Ver qué haría"}</button>
      {answer && <p role={answer.ok ? "status" : "alert"} className={`text-sm ${answer.ok ? "" : "text-error"}`}>{answer.text}</p>}
    </form>
  );
}

function AccountForm({
  data,
  edits,
  onEdits,
  onReader,
  onSaved,
}: {
  data: AccountAi;
  /** The first reader was connected or taken away. */
  onReader: () => void;
  edits: Partial<AiSettingsInput>;
  onEdits: (part: Partial<AiSettingsInput>) => void;
  onSaved: (data: AccountAi, stored: Partial<AiSettingsInput>) => void;
}) {
  const settings = { ...data.settings, ...edits };
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (part: Partial<AiSettingsInput>) => {
    setMessage(null);
    onEdits(part);
  };
  const dirty = JSON.stringify(settings) !== JSON.stringify(data.settings);

  async function send(body: { settings?: Partial<AiSettingsInput>; connect?: string }, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/ai/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: data.account.id, ...body }),
      });
      const payload = await response.json();
      if (!payload.success) throw new Error(payload.error);
      onSaved(payload.data, body.settings ?? {});
      setPasted("");
      setMessage({ ok: true, text: done });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error && error.message ? error.message : "No se ha podido guardar." });
    } finally {
      setBusy(false);
    }
  }

  const longText = (name: "about" | "faq" | "voice" | "never", label: string, example: string) => (
    <label className="flex flex-col gap-2">
      <span className="ui-label">{label}</span>
      <textarea className="ui-field field-sizing-content min-h-28 max-h-96" rows={4} maxLength={12000} placeholder={example} value={settings[name]} onChange={(event) => set({ [name]: event.target.value })} />
    </label>
  );
  const number = (name: "maxPerPersonDay" | "dailyBudgetCents" | "minDelaySeconds" | "maxDelaySeconds", label: string, scale = 1, step = 1) => (
    <label className="flex flex-col justify-between gap-2">
      <span className="ui-label">{label}</span>
      <input
        className="ui-field ui-tabular"
        type="number"
        min={0}
        step={step}
        value={settings[name] / scale}
        onChange={(event) => set({ [name]: Math.round(Number(event.target.value) * scale) })}
      />
    </label>
  );

  return (
    <div className="space-y-4">
      <p className={`rounded-xl border p-4 text-sm ${data.missing ? "border-warning/30 bg-warning/10" : "border-success/30 bg-success/10"}`}>
        {data.missing ?? "La IA está lista. Trabaja en las conversaciones activas que tengan su caja."}
      </p>

      <section className="panel space-y-4 rounded-xl p-5">
        <h2 className="text-base font-medium">1. Conéctala con Claude</h2>
        <p className="text-sm text-muted">Sin claves: le das permiso a OpenReply una sola vez, desde tu cuenta de Claude, y se lo puedes quitar allí cuando quieras.</p>
        {data.connected && <p className="text-sm text-success">✓ Conectada con Claude.</p>}
        <details open={!data.connected} className="space-y-4">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{data.connected ? "Volver a conectarla" : "Cómo se hace, son 3 pasos"}</summary>
          <ol className="list-decimal space-y-5 pl-5 text-sm">
            <li>
              Abre <a className="font-medium text-accent underline" href="https://platform.claude.com/keys/workload-identity" target="_blank" rel="noreferrer">los permisos de Claude</a>, pulsa «Conectar carga de trabajo» y elige «Custom OIDC». En «Nombre» pon lo que quieras, por ejemplo openreply, y marca la casilla del final. Algunos nombres de esa página suenan raros o están en inglés: búscalos tal cual.
            </li>
            <li className="space-y-3">
              <p>Copia allí estos dos datos, cada uno en su casilla. En «Espacios de trabajo» elige el tuyo y deja lo demás como está.</p>
              <Copy label="Emisor" value={data.identity.issuer} />
              <Copy label="Claim de sujeto (sub)" value={data.identity.subject} />
            </li>
            <li className="space-y-3">
              <p>En el último paso, «Probar», sale un cuadro con código. Cópialo entero y pégalo aquí: OpenReply encuentra solo lo que necesita.</p>
              <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void send({ connect: pasted }, "Conectada: Claude ya deja entrar a OpenReply."); }}>
                <textarea className="ui-field min-h-24" rows={3} maxLength={5000} aria-label="Lo que te ha dado Claude" placeholder="Pega aquí el cuadro entero, tal cual" value={pasted} onChange={(event) => setPasted(event.target.value)} />
                <button className="ui-button ui-button-primary" disabled={busy || !pasted.trim()}>Conectar</button>
              </form>
            </li>
          </ol>
        </details>
        <p className="text-sm text-muted">Cada respuesta gasta un poco del saldo de tu cuenta de Claude. Los planes Max, Ultra y Team traen saldo cada mes para esto: se activa en Claude, en Ajustes, Facturación. Con otro plan hay que comprarlo. Sin saldo, la IA no contesta y te avisa para que contestes tú.</p>
      </section>

      <section className="panel space-y-5 rounded-xl p-5">
        <h2 className="text-base font-medium">2. Lo que sabe de ti</h2>
        <p className="text-sm text-muted">Solo puede contar lo que escribas aquí. Si le preguntan otra cosa, dice que no lo sabe o te lo pasa.</p>
        <p className="rounded-lg bg-accent/5 px-3 py-2 text-sm">Para que pueda hablar de precios, fechas o cosas gratis, escríbeselo en una frase completa, por ejemplo: «La mentoría del domingo es gratis.» Solo podrá decirlo así, con tus palabras.</p>
        {longText("about", "Quién eres y qué ofreces", "Soy… Enseño a… Tengo una comunidad gratis donde… Para empresas hacemos…")}
        {longText("faq", "Preguntas que te hacen y qué contestas", "¿Necesito saber programar? No, …\n¿Cuándo son las clases? …")}
        {longText("voice", "Cómo hablas", "De tú, cercano y directo. Frases cortas. Digo «dale caña».")}
        {longText("never", "Lo que nunca tiene que decir o hacer", "No hablar de política. No prometer resultados.")}
      </section>

      <section className="panel space-y-5 rounded-xl p-5">
        <h2 className="text-base font-medium">3. Hasta dónde puede llegar</h2>
        <fieldset className="grid gap-2">
          <legend className="ui-label mb-2">Antes de enviar</legend>
          {([
            [false, "Me lo enseña y yo le doy a enviar", "Te avisa por Slack con cada respuesta. Lo mejor para empezar."],
            [true, "Contesta sola", "Envía sin preguntarte. Solo te consulta si va a decir un precio, un número o una promesa que tú no has escrito, o si contesta en otro idioma."],
          ] as const).map(([value, title, detail]) => (
            <label key={title} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 text-sm ${settings.autoSend === value ? "border-accent bg-accent/5" : "border-border"}`}>
              <input type="radio" name="autoSend" className="mt-1 accent-[var(--ui-accent)]" checked={settings.autoSend === value} onChange={() => set({ autoSend: value })} />
              <span><span className="font-medium">{title}</span><span className="mt-1 block text-xs text-muted">{detail}</span></span>
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          {number("minDelaySeconds", "Tarda en contestar, como poco (segundos)")}
          {number("maxDelaySeconds", "Y como mucho (segundos)")}
          {number("maxPerPersonDay", "Mensajes a la misma persona al día")}
          {number("dailyBudgetCents", "Gasto máximo al día (dólares)", 100, 0.5)}
        </div>
        <p className="ui-tabular text-sm text-muted">Hoy lleva gastados {dollars(data.spentCents)}. Si llega al máximo, Claude deja de contestar y te avisa para que contestes tú.</p>
        <label className="flex flex-col gap-2">
          <span className="ui-label">Cómo se presenta en su primer mensaje</span>
          <textarea className="ui-field field-sizing-content" rows={2} maxLength={200} value={settings.intro} onChange={(event) => set({ intro: event.target.value.replace(/\n/g, " ") })} />
          <span className="text-xs text-muted">Tiene que decir que es una IA: en Europa es obligatorio avisarlo.</span>
        </label>
        <label className="flex flex-col gap-2">
          <span className="ui-label">Calidad de las respuestas</span>
          <select className="ui-field" value={settings.model} onChange={(event) => set({ model: event.target.value as ModelId })}>
            {MODEL_NAMES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      </section>

      <section className="panel space-y-5 rounded-xl p-5">
        <h2 className="text-base font-medium">4. Si a alguien no le llega un recurso o te lo pide</h2>
        <label className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 text-sm ${settings.resend ? "border-accent bg-accent/5" : "border-border"}`}>
          <input type="checkbox" className="mt-1 accent-[var(--ui-accent)]" checked={settings.resend} onChange={(event) => set({ resend: event.target.checked })} />
          <span>
            <span className="font-medium">Mandárselo sin que yo haga nada</span>
            <span className="mt-1 block text-xs text-muted">Cuando te escriben «comenté y no me llega nada» o «me pasas la guía?», busca la campaña y le manda su mensaje tal como lo escribiste. Si esa campaña exige que te sigan antes, aquí también.</span>
          </span>
        </label>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Si no sabe cuál es, le pregunta una vez qué palabra puso o de qué iba el vídeo.</li>
          <li>Te avisa por Slack si no lo encuentra, si ya se lo reenvió y sigue sin llegarle, o si está molesto o habla de un pago.</li>
          <li>A los demás mensajes no les contesta.</li>
        </ul>
        <TryResend account={data.account.id} />
      </section>

      <AiReader account={data.account.id} reader={{ ...data.reader, spent: dollars(data.reader.spentCents) }} onChange={onReader} />

      <div className="sticky bottom-3 flex flex-wrap items-center gap-3 rounded-xl border border-border-hover bg-[var(--ui-elevated)] p-3 shadow-2xl">
        <button type="button" className="ui-button ui-button-primary" disabled={busy || !dirty} aria-busy={busy} onClick={() => void send({ settings: edits }, "Guardado.")}>{dirty ? "Guardar cambios" : "Guardado"}</button>
        {message && <p role={message.ok ? "status" : "alert"} className={`min-w-0 flex-1 text-sm ${message.ok ? "text-success" : "text-error"}`}>{message.text}</p>}
      </div>
    </div>
  );
}
