/**
 * Manda el aviso por el camino que este configurado.
 *
 * Dos caminos a proposito: `SLACK_WEBHOOK_URL` si hay webhook, o el bot que el
 * equipo ya tiene (`SLACK_BOT_TOKEN` + `SLACK_CHANNEL_ID`), para no montar una
 * pieza nueva solo para esto. Si no hay ninguno, no es un error: el aviso sale
 * por el log.
 */
export async function avisarASlack(
  texto: string,
): Promise<{ enviado: true } | { enviado: false; configurado: boolean; motivo: string }> {
  const webhook = process.env.SLACK_WEBHOOK_URL;
  const token = process.env.SLACK_BOT_TOKEN;
  const canal = process.env.SLACK_CHANNEL_ID;

  if (!webhook && !(token && canal)) {
    return {
      enviado: false,
      configurado: false,
      motivo: "Sin SLACK_WEBHOOK_URL ni SLACK_BOT_TOKEN con SLACK_CHANNEL_ID",
    };
  }

  try {
    if (webhook) {
      const res = await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: texto }),
      });
      if (!res.ok) {
        return { enviado: false, configurado: true, motivo: `El webhook de Slack respondio ${res.status}` };
      }
      return { enviado: true };
    }

    const res = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ channel: canal, text: texto }),
    });
    // La API de Slack contesta 200 aunque falle: el error va dentro del cuerpo.
    // `not_in_channel` es el habitual: hay que invitar al bot al canal.
    const cuerpo = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!cuerpo.ok) {
      return { enviado: false, configurado: true, motivo: `Slack rechazo el mensaje: ${cuerpo.error ?? `HTTP ${res.status}`}` };
    }
    return { enviado: true };
  } catch (error) {
    return {
      enviado: false,
      configurado: true,
      motivo: `No se pudo contactar con Slack: ${error instanceof Error ? error.message : "error de red"}`,
    };
  }
}
