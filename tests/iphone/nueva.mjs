// Versión nueva en WebKit + emulador: memoria, datos intactos, edición y choque entre dos personas.
import assert from "node:assert/strict"; import { execSync } from "node:child_process"; import { sembrar, servir, abrir, entrar, listo, pico, memoria, col } from "./comun.mjs"; import { estado } from "./datos.mjs";
execSync("npx esbuild src/services/fragmentos.ts --bundle --platform=node --format=esm --outfile=/tmp/frag.mjs", { stdio: "ignore" });
const { partirEstado } = await import("/tmp/frag.mjs"); await sembrar(partirEstado(estado()).docs);
const foto = async () => { const m = {}; (await col.get()).forEach((d) => { if (d.id.startsWith("sec_prospectos_")) m[d.id] = d.data().payload; }); return m; };
const antes = await foto(); const s = await servir(process.argv[2], 5001); const p = pico(); const a = await abrir(5001); const pg = a.page;
await entrar(pg); let t = Date.now(); await listo(pg); console.log(`MEDIDA primera vez: Inicio en ${Date.now() - t} ms`); await pg.waitForTimeout(12000); console.log(`MEDIDA primera vez (calcula el resumen una sola vez): pico ${p.leer()} MB, reposo ${memoria()} MB`);
console.log("TEXTO INICIO:", (await pg.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 420));
assert.ok((await col.doc("resumen_prospectos").get()).exists, "resumen publicado"); await a.ctx.close(); await a.nav.close();
// Aperturas normales, en un navegador recién abierto como el del teléfono
const { webkit, devices } = await import("playwright"); const b = await abrir(5001); let q = b.page; await entrar(q); await listo(q); await q.waitForTimeout(6000);
for (const v of [2, 3]) { await q.close(); p.reiniciar(); const c = await abrir(5001, b); q = c.page; t = Date.now(); await listo(q); const ms = Date.now() - t; await q.waitForTimeout(10000); console.log(`MEDIDA apertura ${v}: Inicio en ${ms} ms, pico ${p.leer()} MB, reposo ${memoria()} MB, errores ${c.errores.join("|") || "ninguno"}`); assert.deepEqual(c.errores, []); b.errores = c.errores; }
p.reiniciar(); t = Date.now(); await q.getByRole("button", { name: "Prospección" }).first().click(); await q.getByText("Persona Inventada").first().waitFor({ timeout: 120000 }); const ms = Date.now() - t; await q.waitForTimeout(8000);
console.log(`MEDIDA abrir Prospección: ${ms} ms, pico ${p.leer()} MB, reposo ${memoria()} MB`); assert.ok((await q.locator("main").innerText()).includes("21601 registro(s)")); assert.deepEqual(await foto(), antes); console.log("PASO abrir todo no cambió ningún prospecto en la nube");
// Otra persona edita la MISMA parte mientras yo escribo una nota
const doc = Object.keys(antes).find((k) => antes[k].some((c) => c.nombre === "Persona Inventada 7000")); const otro = antes[doc].map((c) => (c.nombre === "Persona Inventada 7001" ? { ...c, estado: "rojo", actualizado: new Date().toISOString() } : c)); await col.doc(doc).set({ payload: otro });
await q.getByPlaceholder("Buscar por nombre").fill("Persona Inventada 7000"); await q.waitForTimeout(1500); await q.getByText("Persona Inventada 7000").first().click(); await q.locator("main textarea").first().fill("nota de prueba"); await q.locator("main").getByRole("button", { name: "Guardar" }).first().click(); await q.waitForTimeout(8000);
const fin = Object.values(await foto()).flat(); const de = (n) => fin.find((c) => c.nombre === n);
assert.ok(JSON.stringify(de("Persona Inventada 7000").notas).includes("nota de prueba")); assert.equal(de("Persona Inventada 7001").estado, "rojo"); assert.equal(fin.length, 21601); assert.equal(new Set(fin.map((c) => c.id)).size, 21601); console.log("PASO dos personas a la vez: quedan los dos cambios y los 21,601 registros");
// La otra persona guarda desde la app nueva: el resumen avisa y mi pantalla se pone al día
const { firmaParte, resumir } = await (async () => { execSync("npx esbuild src/services/seccionPesada.ts --bundle --platform=node --format=esm --outfile=/tmp/sp.mjs", { stdio: "ignore" }); return import("/tmp/sp.mjs"); })();
const f = await foto(); f[doc] = f[doc].map((c) => (c.nombre === "Persona Inventada 7000" ? { ...c, nombre: "Nombre Cambiado Allá", actualizado: new Date().toISOString() } : c)); await col.doc(doc).set({ payload: f[doc] }); await col.doc("resumen_prospectos").set({ payload: resumir(Object.values(f).flat(), Object.fromEntries(Object.entries(f).map(([k, v]) => [k, firmaParte(v)]))) });
await q.getByPlaceholder("Buscar por nombre").fill("Nombre Cambiado"); await q.getByText("Nombre Cambiado Allá").first().waitFor({ timeout: 15000 }); console.log("PASO el cambio de otra persona aparece solo en mi pantalla"); assert.deepEqual(b.errores, []);
p.fin(); await b.nav.close(); s.close(); console.log("PASO COMPLETO"); process.exit(0);
