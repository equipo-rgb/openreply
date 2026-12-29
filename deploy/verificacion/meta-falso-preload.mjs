// Se carga con NODE_OPTIONS="--import ..." en web y worker durante la verificación.
//
// Desvía las llamadas a la Graph API al Instagram falso (servidor-falso.mjs) y
// corta cualquier otra salida a internet dejando constancia, de modo que la
// prueba también sirve para ver a qué servidores intenta hablar la aplicación.

const FALSO = process.env.META_FALSO_URL ?? "http://127.0.0.1:4999";
const META = new Set(["graph.instagram.com", "graph.facebook.com", "api.instagram.com", "lookaside.fbsbx.com", "openreply_voz", "openrouter.ai"]);
const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);
const original = globalThis.fetch;

globalThis.fetch = async function fetchVigilado(entrada, opciones) {
  const url = new URL(entrada instanceof Request ? entrada.url : String(entrada));
  if (LOCAL.has(url.hostname)) return original(entrada, opciones);

  if (META.has(url.hostname)) {
    const destino = `${FALSO}/${url.hostname}${url.pathname}${url.search}`;
    return original(destino, opciones);
  }

  await original(`${FALSO}/__salida`, {
    method: "POST",
    body: JSON.stringify({ host: url.hostname, ruta: url.pathname }),
  }).catch(() => {});
  throw new Error(`Salida bloqueada en la verificación: ${url.hostname}`);
};
