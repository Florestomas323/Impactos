// El navegador no debe conocer la URL ni el token del puente.
// Correr: node --test tests/hyciteSinSecretos.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const archivos = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? archivos(p) : [p];
});

const URL_CONECTAR_PUBLICA = "https://impactos-puente-fase1-production.up.railway.app/conectar";

test("el botón «Conectar oficina virtual» abre exactamente /conectar, sin parámetros", () => {
  const c = readFileSync("src/modules/hycite/conectar.ts", "utf8");
  const urls = [...c.matchAll(/"(https:[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(urls, [URL_CONECTAR_PUBLICA]);
  assert.ok(!/[?#]/.test(urls[0]));
  const u = new URL(urls[0]);
  assert.equal(u.search + u.hash + u.username + u.password, "");
  const s = readFileSync("src/modules/hycite/HyciteSection.tsx", "utf8");
  assert.match(s, />Conectar oficina virtual</);
  assert.match(s, /href=\{URL_CONECTAR_OFICINA\}/);
  assert.match(s, /target="_blank"/);
  assert.match(s, /rel="noopener noreferrer"/);
  assert.match(s, /min-h-\[44px\]/);
  // Solo conectar.ts puede contener la dirección.
  for (const f of archivos("src")) if (!f.endsWith("conectar.ts")) assert.ok(!readFileSync(f, "utf8").includes(URL_CONECTAR_PUBLICA), f);
});

test("src/ no menciona variables del puente ni hosts de Railway", () => {
  for (const f of archivos("src")) {
    // Única excepción: el enlace público /conectar (sin token ni parámetros), en su propio archivo.
    const s = readFileSync(f, "utf8").replace(URL_CONECTAR_PUBLICA, "");
    for (const prohibido of ["IMPACTOS_PUENTE", "VITE_IMPACTOS_PUENTE", "railway.app", "NEXT_PUBLIC_"]) {
      assert.ok(!s.includes(prohibido), `${f} contiene ${prohibido}`);
    }
  }
});

test("el cliente del módulo solo llama a /api/hycite/*", () => {
  const s = readFileSync("src/modules/hycite/hyciteApi.ts", "utf8");
  const urls = [...s.matchAll(/fetch\(\s*`([^`]+)`/g)].map((m) => m[1]);
  assert.deepEqual(urls, ["/api/hycite/${recurso}"]);
});

test(".env.example: flag apagado y sin valores reales", () => {
  const s = readFileSync(".env.example", "utf8");
  assert.match(s, /^IMPACTOS_PUENTE_HABILITADO=false$/m);
  assert.ok(!s.includes("railway.app"));
  assert.match(s, /^IMPACTOS_PUENTE_TOKEN=__PONER_EN_VERCEL_NO_AQUI__$/m);
});
