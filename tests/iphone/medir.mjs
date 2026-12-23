import { execSync } from "node:child_process"; import { sembrar, servir, abrir, entrar, listo, pico, memoria } from "./comun.mjs"; import { estado } from "./datos.mjs";
execSync("npx esbuild src/services/fragmentos.ts --bundle --platform=node --format=esm --outfile=/tmp/frag.mjs", { stdio: "ignore" });
const { partirEstado } = await import("/tmp/frag.mjs");
const docs = partirEstado(estado()).docs; await sembrar(docs);
console.log(`BASE: ${Object.keys(docs).length} documentos, ${(JSON.stringify(docs).length / 1e6).toFixed(1)} MB`);
const s = await servir(process.argv[2], 5001);
const p = pico(); const a = await abrir(5001); await new Promise((r) => setTimeout(r, 2000)); const base = memoria();
await entrar(a.page); const t = Date.now(); await listo(a.page); console.log(`MEDIDA primera vez: Inicio en ${Date.now() - t} ms`);
await a.page.waitForTimeout(12000); console.log(`MEDIDA primera vez: login ${base} MB, pico ${p.leer()} MB, en reposo ${memoria()} MB`);
for (const v of [2, 3]) { p.reiniciar(); await a.page.close(); const b = await abrir(5001, a); const t2 = Date.now(); await listo(b.page); const ms = Date.now() - t2; await b.page.waitForTimeout(12000); console.log(`MEDIDA apertura ${v}: Inicio en ${ms} ms, pico ${p.leer()} MB, reposo ${memoria()} MB, errores ${b.errores.join("|") || "ninguno"}`); a.page = b.page; }
console.log("TEXTO INICIO:", (await a.page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 420));
p.fin(); await a.nav.close(); s.close(); process.exit(0);
