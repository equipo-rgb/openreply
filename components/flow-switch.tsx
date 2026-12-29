"use client";

/** On/off for a conversation. The caller only hears about changes that stuck. */
import { useState } from "react";

export default function FlowSwitch({
  id,
  name,
  isActive,
  onChanged,
  onError,
}: {
  id: string;
  name: string;
  isActive: boolean;
  onChanged: (isActive: boolean, clashes: string[]) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      const response = await fetch(`/api/flows/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !isActive }),
      });
      const payload = await response.json();
      if (response.status === 409) {
        onError(payload.error);
        return;
      }
      if (!payload.success) throw new Error(payload.error);
      onChanged(!isActive, isActive ? [] : payload.clashes);
    } catch {
      onError("No se ha podido cambiar. La conversación sigue como estaba.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isActive}
      aria-busy={busy}
      aria-label={`${isActive ? "Apagar" : "Activar"} ${name}`}
      disabled={busy}
      onClick={() => void toggle()}
      className={`ui-switch relative h-6 w-11 shrink-0 rounded-full transition-colors ${isActive ? "bg-accent" : "bg-surface-hover"}`}
    >
      <span className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm ${isActive ? "left-6" : "left-1"}`} />
    </button>
  );
}
