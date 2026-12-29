// Capturas de todas las pantallas, en escritorio y móvil, con datos ficticios.
//   node capturas.mjs <carpeta>
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const carpeta = process.argv[2];
mkdirSync(carpeta, { recursive: true });
const { ids } = JSON.parse(readFileSync(process.env.ESTADO_VERIFICACION ?? "/tmp/verificacion-estado.json", "utf8"));
const BASE = "http://localhost:3000";
const PANTALLAS = {
  panel: "/dashboard", resumen: "/overview", bandeja: "/inbox", campanas: "/campaigns",
  nueva: "/campaigns/new", importar: "/campaigns/import", detalle: `/campaigns/${ids.botones}`,
  editar: `/campaigns/${ids.apertura}/edit`, registro: "/logs", ajustes: "/settings",
  integraciones: "/integrations", diagnostico: "/diagnostics",
};
if (ids.conversacion)
  Object.assign(PANTALLAS, { conversaciones: "/flows", "conversacion-nueva": "/flows/new", conversacion: `/flows/${ids.conversacion}` });
if (ids.conIa)
  Object.assign(PANTALLAS, { ia: "/ai", contactos: "/contacts", contacto: "/contacts/a1/persona_ia1", "conversacion-ia": `/flows/${ids.conIa}` });
const navegador = await chromium.launch();
const errores = [];
await Promise.all(
  Object.entries({ escritorio: { width: 1440, height: 1000 }, movil: { width: 390, height: 844 } }).map(async ([tam, viewport]) => {
    const dentro = await navegador.newContext({ viewport, reducedMotion: "reduce" });
    await dentro.addCookies([{ name: "authjs.session-token", value: "sesion-de-prueba", url: BASE }]);
    const fuera = await navegador.newContext({ viewport });
    const lista = [
      ...Object.entries(PANTALLAS).map(([n, r]) => [dentro, n, r]),
      [fuera, "acceso", "/login"], [fuera, "correo", "/verify-request"], [fuera, "portada", "/"],
    ];
    for (const [contexto, nombre, ruta] of lista) {
      const pagina = await contexto.newPage();
      pagina.on("pageerror", (e) => errores.push(`${tam} ${ruta}: ${e.message}`));
      const r = await pagina.goto(BASE + ruta, { waitUntil: "load" }).catch((e) => ({ status: () => e.message }));
      if (!r || r.status() !== 200) errores.push(`${tam} ${ruta}: ${r?.status()}`);
      await pagina.waitForTimeout(1200);
      const desborda = await pagina.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      if (desborda) errores.push(`${tam} ${ruta}: se sale por la derecha`);
      // El panel hace scroll por dentro: la página en sí no debe crecer ni
      // recortar contenido a lo ancho.
      const fallos = await pagina.evaluate(() => {
        const main = document.querySelector("#main-content");
        if (!main) return [];
        const lista = [];
        if (document.documentElement.scrollHeight > innerHeight + 1) lista.push("deja un hueco debajo del panel");
        if (main.scrollWidth > main.clientWidth + 1) lista.push("contenido más ancho que el panel");
        return lista;
      });
      for (const f of fallos) errores.push(`${tam} ${ruta}: ${f}`);
      // El panel hace scroll por dentro: se estira para ver la pantalla entera.
      const alto = await pagina.evaluate(() => { const m = document.querySelector("#main-content"); return m ? m.scrollHeight + 160 : 0; });
      if (alto > viewport.height) await pagina.setViewportSize({ width: viewport.width, height: Math.min(alto, 4000) });
      // Sin este respiro, lo que queda por debajo del primer pantallazo sale en blanco.
      if (alto > viewport.height) await pagina.waitForTimeout(500);
      await pagina.screenshot({ path: `${carpeta}/${tam}-${nombre}.png` });
      await pagina.close();
    }
    if (!ids.conIa) return;
    const ajustes = await dentro.newPage();
    await ajustes.setViewportSize({ width: viewport.width, height: 3200 });
    await ajustes.goto(`${BASE}/ai`, { waitUntil: "load" });
    await ajustes.getByRole("button", { name: "Configurar" }).click({ timeout: 15_000 });
    await ajustes.getByText("1. Conéctala con Claude").waitFor({ timeout: 15_000 });
    await ajustes.waitForTimeout(500);
    await ajustes.screenshot({ path: `${carpeta}/${tam}-ia-configurar.png` });
    const reenvio = ajustes.locator("section", { hasText: "4. Si a alguien no le llega un recurso" }).last();
    await reenvio.getByLabel("Pruébalo, no se manda nada").fill("comenté DUO y no me llega nada");
    await reenvio.getByRole("button", { name: "Ver qué haría" }).click();
    await reenvio.getByText("Le mando otra vez").waitFor({ timeout: 15_000 });
    await reenvio.screenshot({ path: `${carpeta}/${tam}-reenvio.png` });
    await ajustes.getByText("Volver a conectarla").click();
    await ajustes.getByRole("button", { name: "Copiar Claim de sujeto (sub)" }).waitFor({ timeout: 5000 });
    await ajustes.screenshot({ path: `${carpeta}/${tam}-ia-conectar.png` });
    await ajustes.close();
    // La caja de la IA abierta y una prueba hablando con ella.
    const pagina = await dentro.newPage();
    let consultas = 0;
    pagina.on("request", (r) => (consultas += r.url().endsWith("/api/ai/try") ? 1 : 0));
    await pagina.goto(`${BASE}/flows/${ids.conIa}`, { waitUntil: "load" });
    await pagina.waitForTimeout(1500);
    if (consultas) errores.push(`${tam}: abrir la conversación ya gasta IA`);
    if (tam === "escritorio") {
      await pagina.getByText("Averigua si quiere aprender o si tiene una empresa").first().click();
      await pagina.getByLabel("Qué tiene que conseguir").waitFor();
      await pagina.waitForTimeout(500);
      await pagina.screenshot({ path: `${carpeta}/${tam}-ia-caja.png` });
      await pagina.getByRole("button", { name: "Probar", exact: true }).click();
    } else await pagina.getByRole("button", { name: "Empezar a hablar con la IA" }).click();
    const campo = pagina.getByLabel("Escribe como si fueras la otra persona");
    await campo.fill("tengo una empresa", { timeout: 15_000 });
    await campo.press("Enter");
    await pagina.getByText("En un rato te contestamos").last().waitFor({ timeout: 15_000 });
    await pagina.waitForTimeout(500);
    await pagina.screenshot({ path: `${carpeta}/${tam}-ia-probar.png` });
    await pagina.close();
  })
);
await navegador.close();
console.log(errores.length ? `Avisos:\n${errores.join("\n")}` : "Sin errores de página");
