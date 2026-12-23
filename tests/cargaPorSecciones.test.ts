// Carga por secciones: Prospección no se baja al abrir y NUNCA se guarda a medias.
import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGuardado } from "../src/services/guardado";
import { partirEstado, unirDocs } from "../src/services/fragmentos";
import { crearResumidor, firmaParte, fusionarTres, leerPartes, leerPartesRest, resumir, valorRest } from "../src/services/seccionPesada";

const reg = (i: number, x: any = {}) => ({ id: `mfx${i.toString(36)}-${i}-a`, nombre: "P" + i, telefono: String(2540000000 + i), estado: "sin_estado", notas: [], historial: [], ...x });
const lote = (n: number, d = 0) => Array.from({ length: n }, (_, i) => reg(d + i));
const clon = (x: any) => JSON.parse(JSON.stringify(x));
const base = () => ({ prospectos: lote(6000), agregados: lote(200, 9000), callLog: { a: 1 } });
const soloLivianas = (d: any) => Object.fromEntries(Object.entries(d).filter(([k]) => !k.startsWith("sec_prospectos")));

// Nube en memoria con la misma comprobación que hace la app al escribir.
function montar(nube: Record<string, any>) {
  const est: any = { escritos: [], pend: null, desfases: 0, estado: null, fallas: [] };
  const g = crearGuardado({
    diferidas: ["prospectos", "docsSocios"], pesadas: ["prospectos"],
    alFallar: (f) => est.fallas.push(f), alPendiente: (r) => { est.pend = r; },
    alDesfase: (n) => { est.desfases++; const c = g.actualizar("prospectos", n)!; est.estado = { ...est.estado, prospectos: fusionarTres(c.base, est.estado.prospectos, c.remoto) }; g.guardar(est.estado, true); },
    escribir: async (docs, esperadas) => {
      const nuevos: any = {};
      Object.keys(esperadas).forEach((id) => { if ((nube[id] === undefined ? "" : firmaParte(nube[id])) !== esperadas[id]) nuevos[id] = clon(nube[id]); });
      if (Object.keys(nuevos).length) throw Object.assign(new Error("x"), { code: "desfase", nuevos });
      docs.forEach(([id, p]) => { nube[id] = p; est.escritos.push(id); });
    },
  });
  return { g, est };
}
const cargar = (g: any, est: any, nube: any) => { g.recibir(clon(Object.fromEntries(Object.entries(nube).filter(([k]) => k.startsWith("sec_prospectos"))))); est.estado = { ...est.estado, prospectos: g.lista("prospectos"), _listas: { prospectos: true } }; };
const quieto = async (g: any) => { for (let i = 0; i < 6; i++) await g.espera(); };

test("sin cargar Prospección, nada de lo que pase en pantalla la escribe", async () => {
  const nube: any = clon(partirEstado(base()).docs), antes = clon(nube); const { g, est } = montar(nube);
  est.estado = unirDocs(g.recibir(clon(soloLivianas(nube)))!);
  for (const prospectos of [undefined, [], [reg(99999)]]) { g.guardar({ ...est.estado, prospectos, callLog: { a: Math.random() } }, true); await quieto(g); }
  assert.ok(est.escritos.length && est.escritos.every((id: string) => id === "sec_misc"));
  Object.keys(antes).filter((k) => k !== "sec_misc").forEach((k) => assert.deepEqual(nube[k], antes[k], k));
  assert.equal("_listas" in nube.sec_misc, false);
});
test("ya cargada: abrir no escribe; editar uno sube solo su parte y recuerda lo pendiente", async () => {
  const nube: any = clon(partirEstado(base()).docs); const { g, est } = montar(nube); est.estado = unirDocs(g.recibir(clon(soloLivianas(nube)))!); cargar(g, est, nube);
  assert.equal(est.estado.prospectos.length, 6000); g.guardar(est.estado, false); await quieto(g); assert.equal(est.escritos.length, 0);
  const id = reg(3000).id; est.estado = { ...est.estado, prospectos: est.estado.prospectos.map((c: any) => c.id === id ? { ...c, estado: "verde" } : c) };
  g.guardar(est.estado, true); await quieto(g);
  assert.equal(est.escritos.length, 1); assert.deepEqual(est.pend.map((c: any) => c.id), [id]); assert.equal(unirDocs(nube).prospectos.length, 6000);
});
test("dos personas a la vez: no se pisa nada y mi cambio de estado no se revierte", async () => {
  const nube: any = clon(partirEstado(base()).docs); const { g, est } = montar(nube); est.estado = unirDocs(g.recibir(clon(soloLivianas(nube)))!); cargar(g, est, nube);
  const doc = Object.keys(nube).find((k) => k.startsWith("sec_prospectos") && nube[k].length > 50)!; const [a, b, c, d] = nube[doc].map((x: any) => x.id);
  // la otra persona: edita b, borra c y agrega uno
  nube[doc] = [reg(77777), ...nube[doc].filter((x: any) => x.id !== c).map((x: any) => x.id === b ? { ...x, estado: "rojo" } : x)];
  // yo, sin saberlo: edito a y borro d
  est.estado = { ...est.estado, prospectos: est.estado.prospectos.filter((x: any) => x.id !== d).map((x: any) => x.id === a ? { ...x, estado: "verde" } : x) };
  g.guardar(est.estado, true); await quieto(g);
  const fin = new Map<string, any>(unirDocs(nube).prospectos.map((x: any) => [x.id, x]));
  assert.equal(est.desfases, 1); assert.equal(fin.get(a).estado, "verde"); assert.equal(fin.get(b).estado, "rojo");
  assert.equal(fin.has(c), false); assert.equal(fin.has(d), false); assert.ok(fin.has(reg(77777).id)); assert.equal(fin.size, 5999); assert.equal(est.fallas.length, 0);
});
test("varias ediciones en cola cuando la nube cambió: se conservan todas", async () => {
  const nube: any = clon(partirEstado(base()).docs); const { g, est } = montar(nube); est.estado = unirDocs(g.recibir(clon(soloLivianas(nube)))!); cargar(g, est, nube);
  const doc = Object.keys(nube).find((k) => k.startsWith("sec_prospectos") && nube[k].length > 50)!; const ids = nube[doc].slice(0, 5).map((x: any) => x.id);
  nube[doc] = nube[doc].map((x: any) => x.id === ids[4] ? { ...x, estado: "azul" } : x);
  ids.slice(0, 4).forEach((id: string, i: number) => { est.estado = { ...est.estado, callLog: { a: i }, prospectos: est.estado.prospectos.map((x: any) => x.id === id ? { ...x, estado: "verde" } : x) }; g.guardar(est.estado, true); });
  await quieto(g);
  const fin = new Map<string, any>(unirDocs(nube).prospectos.map((x: any) => [x.id, x]));
  assert.deepEqual(ids.map((id: string) => fin.get(id).estado), ["verde", "verde", "verde", "verde", "azul"]); assert.equal(fin.size, 6000); assert.deepEqual(unirDocs(nube).callLog, { a: 3 });
});
test("los dos editan el MISMO cliente: se unen notas e historial y manda lo más reciente", () => {
  const b = reg(1), l = { ...b, estado: "verde", actualizado: "2026-12-22T10:00", historial: [{ id: "h1", fecha: "2026-12-22T10:00", tipo: "llamada" }] }, r = { ...b, estado: "rojo", actualizado: "2026-12-22T09:00", historial: [{ id: "h2", fecha: "2026-12-22T09:00", tipo: "llamada" }] };
  const [m] = fusionarTres([b], [l], [r]); assert.equal(m.estado, "verde"); assert.equal(m.historial.length, 2);
});
test("el resumen por partes es igual al de la lista entera y trae solo los que tienen actividad", () => {
  const l = [...lote(500), reg(600, { estado: "naranja", asignado_a: "Tomas", historial: [{ id: "h", tipo: "llamada", fecha: "2026-12-22" }], notas: [{ texto: "x" }] }), reg(601, { eliminado: true, historial: [{ id: "z" }] })];
  const z = crearResumidor(); z.sumar(l.slice(0, 300)); z.sumar(l.slice(300)); const r = z.fin({ a: "1" });
  assert.deepEqual(r, resumir(l, { a: "1" })); assert.deepEqual([r.total, r.vivos, r.sinEstado, r.porLlamar], [502, 501, 501, 501]);
  assert.deepEqual(r.activos!.map((c) => c.id), [reg(600).id]); assert.equal("notas" in r.activos![0], false); assert.deepEqual(r.porAgente, { Tomas: 1 });
});
test("la lectura por partes trae todos los documentos, sin repetir", async () => {
  const ids = Array.from({ length: 23 }, (_, i) => "sec_prospectos_" + (i + 1)).sort(); let consultas = 0;
  const col = { where: () => col, orderBy: () => col, limit(n: number) { return q(ids, n); } } as any;
  const q = (l: string[], n: number): any => ({ startAfter: (u: string) => q(ids.filter((x) => x > u), n), get: async () => { consultas++; const x = l.slice(0, n); return { size: x.length, forEach: (f: any) => x.forEach((id) => f({ id, data: () => ({ payload: [{ id }] }) })) }; } });
  const vistos: string[] = []; await leerPartes(col, "__name__", "prospectos", (d) => { vistos.push(...Object.keys(d)); });
  assert.deepEqual(vistos, ids); assert.equal(consultas, 8);
});
test("lectura directa: mismos datos que el método normal, documento por documento", async () => {
  const aRest = (v: any): any => v === null ? { nullValue: null } : typeof v === "string" ? { stringValue: v } : typeof v === "boolean" ? { booleanValue: v } : typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : Array.isArray(v) ? { arrayValue: v.length ? { values: v.map(aRest) } : {} } : { mapValue: Object.keys(v).length ? { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, aRest(x)])) } : {} };
  const raro = reg(1, { a: null, b: 1.5, c: -3, d: {}, e: [], f: [{ g: [true, "ñ😀"] }], productos: ["x"] });
  assert.deepEqual(valorRest(aRest(raro)), raro); assert.equal(firmaParte([valorRest(aRest(raro))]), firmaParte([raro])); assert.throws(() => valorRest({ geoPointValue: {} }));
  const nube: any = { sec_prospectos_1: [raro], sec_prospectos_10: [], sec_prospectos_2: lote(3) }; const pedidos: any[] = [];
  const traer: any = async (_: string, o: any) => { const q = JSON.parse(o.body).structuredQuery; pedidos.push(o.headers.Authorization); const u = q.startAt?.values[0].referenceValue.split("/").pop() || ""; const id = Object.keys(nube).sort().find((k) => k > u); return { ok: true, json: async () => (id ? [{ document: { name: "p/d/documents/c/" + id, fields: { payload: aRest(nube[id]) } } }] : [{ readTime: "x" }]) }; };
  const todo: any = {}; await leerPartesRest({ proyecto: "p", coleccion: "c", token: async () => "T", traer }, "prospectos", (d) => { Object.assign(todo, d); });
  assert.deepEqual(todo, nube); assert.ok(pedidos.every((x) => x === "Bearer T"));
});
test("si la nube nunca deja de cambiar, se detiene y avisa en vez de repetir sin fin", async () => {
  const fallas: any[] = []; let n = 0, est: any;
  const g = crearGuardado({ diferidas: ["prospectos"], pesadas: ["prospectos"], alFallar: (f) => fallas.push(f), escribir: async () => { n++; throw Object.assign(new Error(), { code: "desfase", nuevos: { sec_prospectos_1: [reg(1), reg(100 + n)] } }); },
    alDesfase: (x) => { const c = g.actualizar("prospectos", x)!; est = { ...est, prospectos: fusionarTres(c.base, est.prospectos, c.remoto) }; g.guardar(est, true); } });
  g.recibir({ sec_prospectos_1: [reg(1)] }); est = { prospectos: [{ ...reg(1), estado: "verde" }], _listas: { prospectos: true } }; g.guardar(est, true); for (let i = 0; i < 20; i++) await g.espera();
  assert.equal(n, 7); assert.equal(fallas[0].tipo, "ciclo"); assert.equal(g.pausado(), true);
});
