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

test("src/ no menciona variables del puente ni hosts de Railway", () => {
  for (const f of archivos("src")) {
    const s = readFileSync(f, "utf8");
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
