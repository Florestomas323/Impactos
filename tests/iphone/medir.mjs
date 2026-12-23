// Memoria de una versión: primera entrada y dos reaperturas, cada una con el navegador recién abierto.
import { execSync } from "node:child_process"; import { sembrar, servir, abrir, entrar, listo, pico, memoria, directas } from "./comun.mjs"; import { estado } from "./datos.mjs";
execSync("npx esbuild src/services/fragmentos.ts --bundle --platform=node --format=esm --outfile=/tmp/frag.mjs", { stdio: "ignore" });
const { partirEstado } = await import("/tmp/frag.mjs"); await sembrar(partirEstado(estado()).docs);
const s = await servir(process.argv[2], 5001), perfil = "/tmp/perfil-" + Date.now();
for (const v of ["primera vez", "reapertura 1", "reapertura 2"]) {
  const p = pico(), a = await abrir(5001, { perfil }); if (v === "primera vez") await entrar(a.page);
  const t = Date.now(); await listo(a.page); const ms = Date.now() - t; await a.page.waitForTimeout(14000);
  console.log(`MEDIDA ${v}: Inicio en ${ms} ms, pico ${p.fin()} MB, reposo ${memoria()} MB, lecturas directas ${directas.n}, errores ${a.errores.join("|") || "ninguno"}`); await a.ctx.close();
}
s.close(); process.exit(0);
