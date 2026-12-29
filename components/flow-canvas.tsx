"use client";

/** The conversation as boxes joined by arrows. */
import "@xyflow/react/dist/base.css";
import {
  Background,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  useUpdateNodeInternals,
  type Edge,
  type Node,
  type NodeChangeset,
  type NodeProps,
} from "@xyflow/react";
import { createContext, use, useEffect, useRef, useState } from "react";
import { describeStep } from "@/components/flow-forms";
import { formatSeconds } from "@/components/audio-field";
import type { FlowDraft } from "@/components/flow-editor";
import { audioOf, findStep, MAX_STEPS, nudgeOf, reachableIds, type FlowStep } from "@/lib/flows/definition";
import {
  arrange,
  CARD_WIDTH,
  GAP_X,
  hasAnswers,
  maxButtons,
  missing,
  readButtons,
  readOutput,
  stepName,
  type Choice,
  type Output,
} from "@/lib/flows/edit";

/** Not a valid step id, so it can never be mistaken for one. */
export const START = "$start";

interface Menu {
  stepId: string;
  output: Output | "add";
  /** Where to draw it, inside the canvas. */
  left: number;
  top: number;
  /** Where a new box goes when the arrow was dropped on an empty spot. */
  at?: { x: number; y: number };
}

interface CanvasProps {
  draft: FlowDraft;
  /** The box being edited or, while trying it out, the one it is at. */
  selected: string | null;
  /** Width covered on the right by the panel, when it is open. */
  covered: number;
  onSelect: (id: string) => void;
  onSteps: (steps: FlowStep[]) => void;
  onStart: (id: string) => void;
  onChoose: (stepId: string, output: Output | "add", choice: Choice) => void;
}

const Actions = createContext<{
  draft: FlowDraft;
  open: (stepId: string, output: Output | "add", spot: Element) => void;
  /** Where the open menu comes from, to light it up. */
  origin: string | null;
} | null>(null);

export default function FlowCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

const nodeTypes = { start: StartBox, step: StepBox };
const ARROW = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: "#8a8f98" };
const WHOLE = { padding: "6%", maxZoom: 1, duration: 200 } as const;
const SPANISH = {
  "node.a11yDescription.default": "Pulsa Intro para editar esta caja.",
  "node.a11yDescription.keyboardDisabled": "Pulsa Intro para editar esta caja.",
  "edge.a11yDescription.default": "",
  "handle.ariaLabel": "Punto de unión",
};

function Canvas({ draft, selected, covered, onSelect, onSteps, onStart, onChoose }: CanvasProps) {
  const { steps } = draft;
  const flow = useReactFlow();
  const frame = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [moving, setMoving] = useState<{ id: string; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);

  // Opens on the first box, as large as it can be read, not on the whole map.
  const ready = useNodesInitialized();
  const opened = useRef(false);
  useEffect(() => {
    const box = frame.current;
    if (!ready || !box || opened.current) return;
    opened.current = true;
    const bounds = flow.getNodesBounds(flow.getNodes());
    const zoom = Math.max(0.7, Math.min(1, (box.clientWidth - 48) / bounds.width, (box.clientHeight - 100) / bounds.height));
    const spare = box.clientWidth - bounds.width * zoom;
    void flow.setViewport({ x: Math.max(24, spare / 2) - bounds.x * zoom, y: 32 - bounds.y * zoom, zoom });
  }, [flow, ready]);

  // The box in use stays in sight with the one it leads to or, when it is the
  // last one, with the one it comes from. Never under the panel.
  useEffect(() => {
    const box = frame.current;
    const node = selected && flow.getNode(selected);
    if (!ready || !box || !node) return;
    const { x, y, zoom } = flow.getViewport();
    const column = CARD_WIDTH + GAP_X;
    const leads = flow.getEdges().some((edge) => edge.source === selected);
    const start = (node.position.x - (leads ? 0 : column)) * zoom + x;
    const top = node.position.y * zoom + y;
    const fitsX = start >= 0 && start + (column + CARD_WIDTH + 24) * zoom <= box.clientWidth - covered;
    const fitsY = top >= 0 && top + (node.measured?.height ?? 200) * zoom <= box.clientHeight - 60;
    if (!fitsX || !fitsY)
      void flow.setViewport({ x: fitsX ? x : x - start + 24, y: fitsY ? y : y - top + 24, zoom }, { duration: 250 });
  }, [flow, ready, selected, covered]);

  const heights = Object.fromEntries(Object.entries(sizes).map(([id, size]) => [id, size.height]));
  const places = arrange(steps, heights);
  const nodes: Node[] = [
    { id: START, type: "start", position: { x: 0, y: 0 }, data: {}, draggable: false, selected: selected === START, measured: sizes[START] },
    ...steps.map((step): Node => ({
      id: step.id,
      type: "step",
      position: moving?.id === step.id ? { x: moving.x, y: moving.y } : places[step.id],
      data: {},
      selected: selected === step.id,
      measured: sizes[step.id],
    })),
  ];
  const arrow = (source: string, sourceHandle: string, target: string): Edge => ({
    id: `${source}:${sourceHandle}`,
    source,
    sourceHandle,
    target,
    markerEnd: ARROW,
    interactionWidth: 24,
  });
  const edges: Edge[] = [
    ...(steps[0] ? [arrow(START, "next", steps[0].id)] : []),
    ...steps.flatMap((step) => {
      const outputs: Output[] = ["next", ...readButtons(step).map((_, index): Output => `b${index}`)];
      return outputs.flatMap((output) => {
        const target = readOutput(step, output);
        return target ? [arrow(step.id, output, target)] : [];
      });
    }),
  ];

  function changed(changes: NodeChangeset) {
    for (const change of changes) {
      if (change.type === "dimensions" && change.dimensions) {
        const { id, dimensions } = change;
        setSizes((current) => ({ ...current, [id]: dimensions }));
      }
      if (change.type === "position" && change.position && change.dragging)
        setMoving({ id: change.id, ...change.position });
    }
  }

  /** Opens the menu at a point of the window, kept inside the canvas. */
  function openAt(stepId: string, output: Output | "add", x: number, y: number, at?: Menu["at"]) {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    setMenu({
      stepId,
      output,
      at,
      left: Math.max(8, Math.min(x - box.left, box.width - covered - 288)),
      top: Math.max(8, Math.min(y - box.top, box.height - 340)),
    });
  }

  const step = menu && findStep(steps, menu.stepId);
  return (
    <Actions
      value={{
        draft,
        origin: menu && `${menu.stepId}:${menu.output}`,
        open: (stepId, output, spot) => {
          const box = spot.getBoundingClientRect();
          const edge = (frame.current?.getBoundingClientRect().right ?? 0) - covered;
          // Beside the dot, on whichever side leaves it uncovered.
          openAt(stepId, output, box.right + 300 < edge ? box.right + 12 : box.left - 292, box.top);
        },
      }}
    >
      <div ref={frame} className="flow-canvas dark relative h-full overflow-hidden rounded-xl border border-border" onKeyDown={(event) => { if (event.key === "Escape") setMenu(null); }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          minZoom={0.3}
          maxZoom={1.4}
          panOnScroll
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          connectOnClick={false}
          connectionDragThreshold={4}
          connectionRadius={70}
          nodeDragThreshold={3}
          nodesFocusable
          edgesFocusable={false}
          ariaLabelConfig={SPANISH}
          onNodesChange={changed}
          onNodeClick={(_, node) => { setMenu(null); onSelect(node.id); }}
          onNodeDragStart={() => setMenu(null)}
          onNodeDragStop={(_, node) => {
            setMoving(null);
            const { x, y } = node.position;
            onSteps(steps.map((other) => (other.id === node.id ? { ...other, at: { x: Math.round(x), y: Math.round(y) } } : other)));
          }}
          onPaneClick={() => setMenu(null)}
          onMoveStart={() => setMenu(null)}
          onEdgeClick={(event, edge) => {
            if (edge.source !== START) openAt(edge.source, edge.sourceHandle as Output, event.clientX, event.clientY);
          }}
          isValidConnection={({ source, target }) => source !== target && target !== START}
          onConnect={({ source, sourceHandle, target }) => {
            if (source === START) onStart(target);
            else onChoose(source, sourceHandle as Output, { do: "go", to: target });
          }}
          onConnectEnd={(event, state) => {
            if (state.toNode || !state.fromNode || state.fromNode.id === START) return;
            const point = "changedTouches" in event ? event.changedTouches[0] : event;
            const spot = flow.screenToFlowPosition({ x: point.clientX, y: point.clientY });
            openAt(state.fromNode.id, state.fromHandle?.id as Output, point.clientX, point.clientY, {
              x: Math.round(spot.x),
              y: Math.round(spot.y) - 40,
            });
          }}
        >
          <Background gap={22} size={1.5} />
          <Panel position="bottom-left" className="flex gap-2">
            <button type="button" className="ui-button bg-surface" onClick={() => void flow.zoomOut()}>Alejar</button>
            <button type="button" className="ui-button bg-surface" onClick={() => void flow.zoomIn()}>Acercar</button>
            <button type="button" className="ui-button bg-surface" onClick={() => void flow.fitView(WHOLE)}>Ver todo</button>
            {steps.some((other) => other.at) && (
              <button
                type="button"
                className="ui-button bg-surface"
                onClick={() => {
                  onSteps(steps.map((other) => ({ ...other, at: undefined })));
                  window.setTimeout(() => void flow.fitView(WHOLE), 50);
                }}
              >
                Ordenar cajas
              </button>
            )}
          </Panel>
        </ReactFlow>
        {menu && step && (
          <NextMenu
            key={`${menu.stepId}:${menu.output}:${menu.left}:${menu.top}`}
            menu={menu}
            step={step}
            steps={steps}
            onPick={(choice) => { setMenu(null); onChoose(menu.stepId, menu.output, choice); }}
            onClose={() => setMenu(null)}
          />
        )}
      </div>
    </Actions>
  );
}

/** The one question of the editor: what happens next? */
function NextMenu({
  menu,
  step,
  steps,
  onPick,
  onClose,
}: {
  menu: Menu;
  step: FlowStep;
  steps: FlowStep[];
  onPick: (choice: Choice) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  const isButton = menu.output !== "next";
  const button = isButton && menu.output !== "add" ? readButtons(step)[Number(menu.output.slice(1))] : null;
  const robot = step.type === "ai";
  const title = button
    ? robot
      ? `Si la IA elige «${button.title || "este camino"}»`
      : `Al pulsar «${button.title || "este botón"}»`
    : isButton
      ? robot ? "¿Adónde lleva el camino nuevo?" : "¿Qué hace el botón nuevo?"
      : robot
        ? "Si la IA no lo consigue"
        : hasAnswers(step)
        ? "Si escribe otra cosa"
        : `Después de ${stepName(steps, step.id)}`;
  const target = menu.output === "add" ? null : readOutput(step, menu.output);
  const others = steps.filter((other) => other.id !== step.id && other.id !== target && other.type !== "handoff");
  const full = steps.length >= MAX_STEPS;
  const item = "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-hover";
  return (
    <div ref={box} role="dialog" aria-label="Qué pasa después" className="absolute z-10 max-h-[332px] w-[280px] overflow-y-auto rounded-xl border border-border-hover bg-[var(--ui-elevated)] p-2 shadow-2xl" style={{ left: menu.left, top: menu.top }}>
      <div className="flex items-center justify-between gap-2 pb-1 pl-3">
        <p className="min-w-0 break-words text-sm font-medium">{title}</p>
        <button type="button" className="order-last min-h-9 px-3 text-xs text-muted hover:text-foreground" onClick={onClose}>Cerrar</button>
      </div>
      {!full && (
        <button type="button" className={item} onClick={() => onPick({ do: "message", at: menu.at })}>
          <span aria-hidden="true">💬</span> Mandar otro mensaje
        </button>
      )}
      {!full && (
        <button type="button" className={item} onClick={() => onPick({ do: "audio", at: menu.at })}>
          <span aria-hidden="true">🎤</span>
          <span>Mandar un audio mío<span className="block text-xs text-muted">Lo grabas aquí o lo subes del móvil</span></span>
        </button>
      )}
      {!full && !robot && (
        <button type="button" className={item} onClick={() => onPick({ do: "ai", at: menu.at })}>
          <span aria-hidden="true">🤖</span>
          <span>Que conteste la IA<span className="block text-xs text-muted">Habla con la persona y elige el camino</span></span>
        </button>
      )}
      {isButton && !robot && (
        <button type="button" className={item} onClick={() => onPick({ do: "link" })}>
          <span aria-hidden="true">🔗</span> Abrir un enlace
        </button>
      )}
      {(!full || steps.some((other) => other.type === "handoff")) && (
        <button type="button" className={item} onClick={() => onPick({ do: "handoff", at: menu.at })}>
          <span aria-hidden="true">🙋</span>
          <span>Te toca a ti<span className="block text-xs text-muted">Te llega un aviso a Slack y sigues tú</span></span>
        </button>
      )}
      {target && (
        <button type="button" className={`${item} text-error`} onClick={() => onPick({ do: "end" })}>
          <span aria-hidden="true">✕</span> Quitar la flecha
        </button>
      )}
      {others.length > 0 && (
        <>
          <p className="px-3 pb-1 pt-3 text-xs text-muted">O ir a uno que ya tienes</p>
          {others.map((other) => (
            <button key={other.id} type="button" className={item} onClick={() => onPick({ do: "go", to: other.id })}>
              <span className="truncate">{describeStep(steps, other)}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
}

function StartBox({ selected }: NodeProps) {
  const { draft } = use(Actions)!;
  return (
    <div className={`flow-box is-start ${selected ? "is-selected" : ""}`} style={{ width: CARD_WIDTH }}>
      <p className="flow-title"><span aria-hidden="true">⚡</span>Empieza aquí</p>
      <div className="space-y-2 p-3 text-sm">
        {draft.trigger === "FOLLOW" ? (
          <p>Cuando alguien empieza a seguirte</p>
        ) : draft.trigger === "RESOURCE" ? (
          <>
            <p>Cuando alguien comenta un reel y recibe el recurso</p>
            <p className={`text-xs ${draft.matchAll || draft.campaignIds.length > 0 ? "text-muted" : "text-warning"}`}>
              {draft.matchAll ? "En todas tus campañas" : draft.campaignIds.length === 0 ? "Falta elegir la campaña" : `En ${draft.campaignIds.length} ${draft.campaignIds.length === 1 ? "campaña" : "campañas"}`}
            </p>
          </>
        ) : draft.trigger === "STORY" && draft.matchAll ? (
          <p>Cuando alguien contesta a una historia</p>
        ) : (
          <>
            <p>{draft.trigger === "STORY" ? "Cuando alguien contesta a una historia con la palabra" : "Cuando alguien te escribe la palabra"}</p>
            <p className="flex flex-wrap gap-1">
              {draft.keywords.map((keyword) => (
                <span key={keyword} className="rounded-md bg-accent/15 px-2 py-1 text-xs font-semibold text-accent">{keyword}</span>
              ))}
              {draft.keywords.length === 0 && <span className="text-xs text-warning">Falta la palabra</span>}
            </p>
          </>
        )}
      </div>
      <Handle id="next" type="source" position={Position.Right} className="flow-dot is-joined" />
    </div>
  );
}

function StepBox({ id, selected }: NodeProps) {
  const { draft, open, origin } = use(Actions)!;
  const { steps } = draft;
  const step = findStep(steps, id);
  const refresh = useUpdateNodeInternals();
  const shape = step ? `${step.type}:${readButtons(step).map((button) => (button.url === undefined ? "b" : "l")).join("")}` : "";
  // Its dots move when the buttons change, and the arrows have to follow.
  useEffect(() => refresh(id), [refresh, id, shape]);
  if (!step) return null;

  const problem = missing(step);
  const lost = !reachableIds(steps).has(id);
  const buttons = readButtons(step);
  const audio = audioOf(step);
  const dot = (output: Output) => {
    const joined = readOutput(step, output) !== null;
    return (
      <Handle
        id={output}
        type="source"
        position={Position.Right}
        className={`flow-dot ${joined ? "is-joined" : ""} ${origin === `${id}:${output}` ? "is-open" : ""}`}
        title={joined ? "Cambiar qué pasa después" : "Elegir qué pasa después"}
        onClick={(event) => { event.stopPropagation(); open(id, output, event.currentTarget); }}
      >
        {joined ? null : "+"}
      </Handle>
    );
  };

  return (
    <div className={`flow-box ${selected ? "is-selected" : ""} ${step.type === "handoff" ? "is-person" : step.type === "ai" ? "is-ai" : ""}`} style={{ width: CARD_WIDTH }}>
      <Handle type="target" position={Position.Left} className="flow-entry" isConnectableStart={false} />
      <p className="flow-title">
        <span aria-hidden="true">{step.type === "handoff" ? "🙋" : step.type === "ai" ? "🤖" : audio ? "🎤" : "💬"}</span>
        {stepName(steps, id)}
      </p>
      <div className="p-3">
        <div className="space-y-2 text-sm">
          {audio && audio.id && <p className="rounded-xl bg-accent/15 px-3 py-2 font-medium text-accent">▶ <span className="ui-tabular">{formatSeconds(audio.seconds)}</span></p>}
          {audio?.id && step.text && <p className="line-clamp-3 break-words px-1 text-xs text-muted">Nota para ti: {step.text}</p>}
          {!audio?.id && (step.text || step.type !== "handoff") && (
            <p className={`line-clamp-6 whitespace-pre-wrap break-words rounded-xl bg-surface-hover px-3 py-2 ${step.text ? "" : "text-muted"}`}>{(audio ? "" : step.text.replaceAll("{username}", "(su usuario)")) || (step.type === "ai" ? "Toca para decirle qué tiene que conseguir" : audio ? "Falta grabarlo. Toca aquí" : "Toca para escribir el mensaje")}</p>
          )}
          {step.type === "ai" && step.ask.length > 0 && <p className="line-clamp-3 break-words text-xs text-muted">Averigua: <span className="text-foreground">{step.ask.join(", ")}</span></p>}
          {step.type === "ai" && buttons.length > 0 && <p className="text-xs text-muted">La IA elige uno de estos caminos:</p>}
          {buttons.map((button, index) => (
            <div key={index} className="relative -mr-3 pr-3">
              <span className={`rounded-lg border border-border-hover px-3 py-2 font-medium ${step.type === "ai" ? "line-clamp-3" : "block truncate text-center"}`}>{button.title || (step.type === "ai" ? "Camino sin nombre" : "Botón sin nombre")}{button.url !== undefined && <span aria-label="abre un enlace"> ↗</span>}</span>
              {button.url === undefined && dot(`b${index}`)}
            </div>
          ))}
        </div>
        {step.type === "handoff" && <p className="mt-2 text-xs text-muted">Te llega un aviso a Slack y sigues tú.</p>}
        {nudgeOf(step) && <p className="mt-2 text-xs text-muted">⏰ Si no contesta, se lo recuerda una vez</p>}
        {step.tag && <p className="mt-2 truncate text-xs text-muted">Pone la etiqueta <strong className="font-medium text-foreground">{step.tag}</strong></p>}
        {buttons.length < maxButtons(step) && (
          <button type="button" className={`nodrag mt-2 min-h-9 w-full rounded-lg border border-dashed text-xs hover:bg-surface-hover ${origin === `${id}:add` ? "border-accent text-accent" : "border-[var(--ui-faint)]"}`} onClick={(event) => { event.stopPropagation(); open(id, "add", event.currentTarget); }}>
            {step.type === "ai" ? "Añadir camino" : "Añadir botón"}
          </button>
        )}
        {problem && (!audio || audio.id) && <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">{problem}</p>}
        {lost && <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">Ninguna flecha llega aquí</p>}
      </div>
      {step.type !== "handoff" && (
        <div className="relative border-t border-border py-3 pl-3 pr-6 text-right text-[13px]">
          {step.type === "ai" ? "Si no lo consigue" : hasAnswers(step) ? "Si escribe otra cosa" : step.type === "question" ? "Cuando conteste" : step.next ? "Luego sigue con" : "¿Qué pasa después?"}
          {dot("next")}
        </div>
      )}
    </div>
  );
}
