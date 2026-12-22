// Cobranza y Cumpleaños salen de la interfaz (vivirán en Hy-Cite). Los datos y lo compartido se conservan.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { canTab, PESTANAS_RETIRADAS } from "../src/auth/access";
import { can } from "../src/auth/permissions";

const leer = (p: string) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const APP = leer("../src/App.tsx"), NAV2 = leer("../src/components/NavV2.tsx");
const NAV = APP.slice(APP.indexOf("const NAV=["), APP.indexOf("\n", APP.indexOf("const NAV=[")));

test("ni el menú clásico ni el v2 los listan, y ninguna pantalla los monta", () => {
  assert.ok(NAV.includes('id:"reclutamiento"') && NAV.includes('id:"rutas"') && NAV.includes('id:"hycite"'));
  for (const id of PESTANAS_RETIRADAS) {
    assert.equal(NAV.includes(`id:"${id}"`), false, id);
    assert.equal(NAV2.includes(`"${id}"`), false, id);
    assert.equal(APP.includes(`tab==="${id}"`), false, id);
    assert.equal(APP.includes(`destino="${id}"`), false, id);
  }
  assert.equal(/<CobranzaSection|<CumpleSection/.test(APP), false);
});
test("cerrados para todos los roles, en los dos modos", () => {
  for (const id of PESTANAS_RETIRADAS) {
    for (const legacyRole of ["Distribuidor", "Supervisor", "Telemarketing", "Cobranza"]) assert.equal(canTab(id, { mode: "legacy", legacyRole }), false);
    for (const role of ["super_admin", "distribuidor", "telemarketing_ventas", "telemarketing_cobranza"]) assert.equal(canTab(id, { mode: "v2", user: { role, status: "active" } }), false);
  }
});
test("lo compartido sigue: saldo en Distribución, incentivos, cumpleaños de hoy y permisos de datos", () => {
  assert.ok(APP.includes("infoCobranza={cobranzaClientes") && APP.includes("<IncentivosCobranzaPanel") && APP.includes("mergeCobranza("));
  assert.ok(APP.includes("cumpleanosDeHoy(cumpleanos, allData)"));
  assert.equal(can({ role: "telemarketing_cobranza", status: "active" }, "cobranza.view"), true);
});
