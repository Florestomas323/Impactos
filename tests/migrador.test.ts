// Migrador por lotes con 31,361 registros inventados (sin red, sin Firebase).
import { test } from "node:test";
import assert from "node:assert/strict";
import { joinLegacyDocs, planMigration, verifyMigration, mapLegacyRole } from "../src/services/migration";
import { partirEstado } from "../src/services/fragmentos";
// @ts-ignore
import { ejecutarMigracion, revisarPlan, planEquipo, crearInvitaciones, entradasIndice, TOPE_INDICES, hacerLotes } from "../scripts/lib/migrador.mjs";
// @ts-ignore
import { dbConLimites } from "./firestoreConLimites.mjs";
// @ts-ignore
import { estadoInventado } from "./datosInventados.mjs";

const estado = joinLegacyDocs(partirEstado(estadoInventado()).docs);   // mismo formato partido que tiene la nube
const plan = planMigration(estado, "impactos");
const enRecords = (db: any) => [...db.data.keys()].filter((k: string) => k.startsWith("workspaces/impactos/records/")).length;
const correr = (db: any, p: any = plan) => ejecutarMigracion({ db, app: "impactos", plan: p, esperaMs: 0 });

test("el avance viejo (una clave por registro) SÍ rebasa el límite de índices", async () => {
  const hechos = Object.fromEntries(plan.records.map((r) => [`records/${r.id}`, true]));
  assert.equal(entradasIndice({ hechos }), 62722);
  await assert.rejects(dbConLimites().collection("x").doc("v1").set({ hechos }), /too many index entries/);
});

test("31,361 registros completos: todo entra, idéntico, y ningún documento se acerca al límite", async () => {
  assert.equal(plan.records.length, 31361); assert.equal(verifyMigration(estado, plan, "impactos").ok, true);
  const db = dbConLimites(); const r = await correr(db);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
  assert.equal(r.creados.records, 31361); assert.equal(enRecords(db), 31361); assert.equal(r.creados.appts, 900);
  assert.equal(r.comprobados, 31361 + 900 + Object.keys(plan.shared).length);
  assert.ok(db.st.maxIndices < TOPE_INDICES / 100, "máx. índices: " + db.st.maxIndices);
  const uno = plan.records[12345]; assert.deepEqual(db.data.get("workspaces/impactos/records/" + uno.id), JSON.parse(JSON.stringify(uno)));
  // segunda corrida: no crea ni duplica nada
  const r2 = await correr(db); assert.equal(r2.ok, true); assert.equal(r2.creados.records, 0); assert.equal(r2.lotesSaltados, r2.lotes); assert.equal(enRecords(db), 31361);
});

test("se corta a la mitad: no queda dada por terminada y al repetir continúa donde quedó", async () => {
  const db = dbConLimites(); db.st.fallar = (n: number) => n > 50;
  const r = await correr(db);
  assert.equal(r.ok, false); assert.ok(r.errores.length > 0); assert.equal(enRecords(db), 50 * 300);
  assert.equal(db.data.get("workspaces/impactos/_migration/v1").estado, "incompleta");
  db.st.fallar = () => false;
  const r2 = await correr(db);
  assert.equal(r2.ok, true); assert.equal(r2.creados.records, 31361 - 15000); assert.equal(r2.lotesSaltados, 50); assert.equal(enRecords(db), 31361);
});

test("fallas pasajeras, o un envío que entró sin confirmarse: reintenta sin duplicar", async () => {
  const db = dbConLimites(); db.st.fallar = (n: number) => n % 7 === 0; db.st.trasCommit = (n: number) => n % 11 === 0;
  const r = await correr(db); assert.equal(r.ok, true); assert.equal(enRecords(db), 31361);
});

test("no sobrescribe lo que ya existe, y avisa si es distinto", async () => {
  const db = dbConLimites(); const ruta = "workspaces/impactos/records/" + plan.records[5].id;
  db.data.set(ruta, { id: plan.records[5].id, nombre: "Otro" });
  const r = await correr(db); assert.equal(r.ok, false); assert.deepEqual(r.distintos, ["records/" + plan.records[5].id]); assert.equal(db.data.get(ruta).nombre, "Otro");
});

test("un documento que no cabe o un id inválido detienen todo ANTES de escribir", async () => {
  const mal = { ...plan, records: [{ ...plan.records[0], id: "a/b" }, { ...plan.records[1], notas: "x".repeat(1_100_000) }] } as any;
  assert.equal(revisarPlan(mal, "impactos").length, 2);
  const db = dbConLimites(); const r = await correr(db, mal); assert.equal(r.ok, false); assert.equal(db.data.size, 0);
  const pesados = Array.from({ length: 50 }, (_, i) => ({ id: "p" + i, datos: { t: "x".repeat(500_000) } }));
  assert.ok(hacerLotes(pesados).every((l: any[]) => l.length <= 8), "los lotes también se parten por peso");
});

test("citas con id repetido: queda una y se avisa", () => {
  const p = planMigration({ appts: [{ id: "a" }, { id: "a" }, { id: "b" }] }, "impactos");
  assert.deepEqual(p.appts.map((a: any) => a.id), ["a", "b"]); assert.ok(p.warnings.some((w) => /id repetido a/.test(w)));
});

test("equipo: roles nuevos, Súper Admin sin invitación y aviso de cupos", async () => {
  const e = planEquipo(estado, mapLegacyRole, "jefe@prueba.test");
  assert.deepEqual(e.equipo.map((u: any) => u.rolNuevo), ["super_admin", "distribuidor", "supervisor", "telemarketing_ventas", "telemarketing_cobranza"]); assert.deepEqual(e.excede, []);
  const db = dbConLimites(); assert.equal(await crearInvitaciones({ db, app: "impactos", equipo: e.equipo }), 4); assert.equal(await crearInvitaciones({ db, app: "impactos", equipo: e.equipo }), 0);
  assert.equal(db.data.has("invitations/jefe@prueba.test"), false);
  const muchos = { cuentasCustom: Array.from({ length: 7 }, (_, i) => ({ email: `t${i}@x.test`, rol: "Telemarketing" })) };
  assert.equal(planEquipo(muchos, mapLegacyRole, "").excede.length, 1);
});
