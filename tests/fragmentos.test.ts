// Guardado por fragmentos (bug del 2026-12-21: Prospección se duplicaba sola).
import { test } from "node:test";
import assert from "node:assert/strict";
import { asignacionDesdeDocs, bytesDoc, jsonCanonico, partirEstado, TOPE_FIRESTORE, TOPE_FRAG, unirDocs } from "../src/services/fragmentos";
import { mergeBase, mergeClienteBase, repararIdsEstado, resolverRepetidos } from "../src/services/sincronizacion";
import { crearGuardado, Falla, MAX_AUTO } from "../src/services/guardado";
import { aplicarLimpieza, deshacerLimpieza, planLimpieza } from "../src/services/duplicados";
import { genId } from "../src/utils/ids";

let serie = 0;
const persona = (extra: any = {}) => { const i = serie++; return {
  id: genId(), nombre: "Persona Ficticia " + i, telefono: String(2540000000 + i), direccion: "123 Calle Ñandú " + i, ciudad: "Temple", cp: "76501", cuenta: "",
  relleno: "x".repeat(300), estado: "sin_estado", venta: false, notas: [], historial: [], eliminado: false, actualizado: "", creado: "2026-12-21T10:00:00Z", ...extra }; };
const lote = (n: number) => Array.from({ length: n }, () => persona());
const clon = (x: any) => JSON.parse(JSON.stringify(x));
const tels = (l: any[]) => new Set(l.map((c) => c.telefono)).size;

// Reparto VIEJO (5 tramos por cantidad), para partir de datos como los de producción.
const viejos = (sec: string, l: any[]) => { const t = Math.ceil(l.length / 5); return Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`sec_${sec}_${n}`, l.slice((n - 1) * t, n * t)])); };

// Un aparato con la app abierta, contra una nube que rechaza documentos de más de 1 MB.
class Nube { docs: Record<string, any> = {}; aparatos: Aparato[] = []; rechazar: null | (() => any) = null; intentos = 0; tope = TOPE_FIRESTORE;
  async escribir(docs: Array<[string, any]>) {
    this.intentos++;
    if (this.rechazar) throw this.rechazar();
    if (docs.some(([, p]) => bytesDoc(p) > this.tope)) throw Object.assign(new Error("exceeds the maximum allowed size"), { code: "invalid-argument" });
    docs.forEach(([id, p]) => { this.docs[id] = clon(p); });
    this.aparatos.forEach((a) => a.llega(Object.fromEntries(docs)));
  } }
class Aparato { estado: any = {}; fallas: Falla[] = []; g; t = 0; sucio = false;
  constructor(public nube: Nube, cache: any = {}) {
    this.estado = cache;
    this.g = crearGuardado({ escribir: (d) => nube.escribir(d), alFallar: (f) => this.fallas.push(f), ahora: () => this.t });
    nube.aparatos.push(this); this.llega(nube.docs);
  }
  llega(docs: any) { const m = this.g.recibir(clon(docs)); if (!m) return; const p: any = unirDocs(m);
    ["agregados", "prospectos"].forEach((s) => { if (p[s]) p[s] = mergeBase(this.estado[s], p[s]); });
    this.estado = repararIdsEstado({ ...this.estado, ...p }); this.sucio = true; }
  editar(fn: any) { this.estado = fn(this.estado); this.sucio = false; this.g.guardar(this.estado, true); }
}
async function asentar(n: Nube) { let v = 0;
  for (; v < 50; v++) { await Promise.all(n.aparatos.map((a) => a.g.espera())); const s = n.aparatos.filter((a) => a.sucio); if (!s.length) break; s.forEach((a) => { a.sucio = false; a.g.guardar(a.estado, false); }); }
  return v; }
const importar = (l: any[]) => (s: any) => ({ ...s, prospectos: [...l, ...(s.prospectos || [])] });

test("Importar 18,111 en lotes: nada se pierde, nada se duplica, ningún fragmento pasa del tope", async () => {
  const nube = new Nube(); nube.docs = viejos("prospectos", lote(3908));
  const a = new Aparato(nube), b = new Aparato(nube);
  for (let i = 0; i < 18; i++) { a.editar(importar(lote(1000))); await asentar(nube); }
  assert.equal(a.fallas.length + b.fallas.length, 0);
  for (const l of [a.estado.prospectos, b.estado.prospectos, unirDocs(nube.docs).prospectos]) { assert.equal(l.length, 21908); assert.equal(tels(l), 21908); }
  assert.ok(Object.keys(nube.docs).length > 6);
  Object.entries(nube.docs).forEach(([id, p]) => assert.ok(bytesDoc(p) <= TOPE_FRAG, id));
  const antes = nube.intentos;                         // abierto y sin tocar nada: no escribe más
  a.sucio = b.sucio = true; await asentar(nube);
  assert.equal(nube.intentos, antes);
});

test("Un fragmento que ya estaba casi lleno en producción se acomoda sin fallar", async () => {
  const nube = new Nube(); nube.docs = viejos("prospectos", lote(8500));   // ~1 MB por fragmento
  const a = new Aparato(nube);
  a.editar(importar(lote(50))); await asentar(nube);
  assert.equal(a.fallas.length, 0); assert.equal(unirDocs(nube.docs).prospectos.length, 8550);
});

test("Agregar un registro no reescribe los demás fragmentos", () => {
  const nube = viejos("prospectos", lote(3000));
  const estado = unirDocs(nube), asig = asignacionDesdeDocs(nube);
  const r = partirEstado({ prospectos: [persona(), ...estado.prospectos] }, asig);
  const cambiados = Object.keys(nube).filter((id) => jsonCanonico(r.docs[id]) !== jsonCanonico((nube as any)[id]));
  assert.deepEqual(cambiados, ["sec_prospectos_1"]);
  const otra = partirEstado({ prospectos: r.docs && unirDocs(r.docs).prospectos }, r.asignacion);
  assert.equal(jsonCanonico(otra.docs), jsonCanonico(r.docs));       // guardar de nuevo = lo mismo
});

test("Nube a medias: el mismo registro en dos fragmentos sale una sola vez", () => {
  const l = lote(10);
  const docs = { sec_prospectos_1: l.slice(0, 6), sec_prospectos_2: l.slice(4) };
  assert.equal(unirDocs(docs).prospectos.length, 10);
  assert.deepEqual(unirDocs(docs), unirDocs(clon(docs)));
});

test("Mismo id viejo pero clientes distintos: se conservan ambos, con id estable", () => {
  const l = [{ id: 7, nombre: "Ana", telefono: "2541110000" }, { id: 7, nombre: "Luis", telefono: "2542220000" }, { nombre: "Sin id", telefono: "2543330000" }];
  const r1 = resolverRepetidos(clon(l)), r2 = resolverRepetidos(clon(l));
  assert.equal(r1.length, 3); assert.equal(new Set(r1.map((c: any) => c.id)).size, 3);
  assert.deepEqual(r1, r2);
  assert.equal(mergeBase(r1, resolverRepetidos(clon(l))).length, 3);
});

test("Si el guardado falla NO se reintenta solo; con un cambio o Reintentar, sí, y sin duplicar", async () => {
  const nube = new Nube(); nube.docs = viejos("prospectos", lote(500));
  const a = new Aparato(nube);
  nube.rechazar = () => Object.assign(new Error("exceeds the maximum size"), { code: "invalid-argument" });
  a.editar(importar(lote(100))); await asentar(nube);
  assert.equal(nube.intentos, 1); assert.equal(a.fallas[0].tipo, "tamano");
  for (let i = 0; i < 20; i++) { a.sucio = true; await asentar(nube); }     // la nube sigue avisando
  assert.equal(nube.intentos, 1);
  assert.equal(a.estado.prospectos.length, 600);                            // nada se perdió ni se duplicó
  nube.rechazar = null; a.g.reintentar(); a.g.guardar(a.estado, false); await asentar(nube);
  assert.equal(unirDocs(nube.docs).prospectos.length, 600);
});

test("Un documento que no cabe ni se envía, y no bloquea a los demás", async () => {
  const nube = new Nube(); const a = new Aparato(nube);
  a.editar(() => ({ agregados: lote(3), notificaciones: "x".repeat(1_100_000) })); await asentar(nube);
  assert.deepEqual(a.fallas.map((f) => [f.tipo, f.ids]), [["tamano", ["sec_misc"]]]);
  assert.equal(nube.docs.sec_agregados_1.length, 3); assert.equal(nube.docs.sec_misc, undefined);
});

test("Freno: si otro aparato pelea por lo mismo, el guardado automático se detiene", async () => {
  const nube = new Nube(); nube.docs = viejos("prospectos", lote(20));
  const a = new Aparato(nube, { prospectos: lote(1) });
  const original = clon(nube.docs);
  for (let i = 0; i < 40; i++) { a.g.guardar(a.estado, false); await a.g.espera(); nube.docs = clon(original); a.llega(nube.docs); }
  assert.ok(nube.intentos <= MAX_AUTO); assert.equal(a.fallas.at(-1)!.tipo, "ciclo");
});

test("Cobranza y claves sueltas viajan completas", () => {
  const estado = { cobranza: { cfg: { x: 1 }, clientesData: Object.fromEntries(Array.from({ length: 30 }, (_, i) => ["c" + i, { saldo: i, _t: 1 }])) }, appts: [{ id: 1, a: 1 }, { id: 1, a: 2 }], reclutamiento: [{ id: "r" }], callLog: { d: { T: 2 } }, docsSocios: { s1: { a: "b" } } };
  assert.deepEqual(unirDocs(partirEstado(estado).docs), estado);
});

test("La versión más reciente decide si está en papelera", () => {
  const v = { id: "a", actualizado: "2026-01-01", eliminado: false }, n = { id: "a", actualizado: "2026-02-01", eliminado: true };
  assert.equal(mergeClienteBase(v, n).eliminado, true); assert.equal(mergeClienteBase(n, v).eliminado, true);
  assert.equal(mergeClienteBase(n, { ...v, actualizado: "2026-03-01" }).eliminado, false);
  assert.equal(mergeClienteBase({ id: "a", eliminado: true }, { id: "a", eliminado: false }).eliminado, true);
});

test("Limpieza: une copias, no toca familiares ni citas, respeta secciones y se puede deshacer", () => {
  const nota = { texto: "llamar", fecha: "2026-12-01", agente: "T" }, h = { id: "h1", tipo: "llamada", fecha: "2026-12-02" };
  const o = persona({ nombre: "Ana Ruiz", telefono: "(254) 111-0000", notas: [nota], estado: "naranja" });
  const c1 = { ...o, id: genId(), telefono: "+1 254 111 0000", nombre: "ana  ruiz", notas: [], historial: [h], cuenta: "RP-1", estado: "sin_estado" }, c2 = { ...o, id: genId(), notas: [] };
  const familiar = persona({ nombre: "Beto Ruiz", telefono: "2541110000" });
  const conCita = [persona({ nombre: "Eva", telefono: "2542220000" })]; conCita.push({ ...conCita[0], id: genId() });
  const estado = { prospectos: [c2, o, c1, familiar, ...conCita, persona({ telefono: "" }), persona({ telefono: "" })], agregados: [{ ...o, id: genId() }],
    appts: conCita.map((c) => ({ id: genId(), sourceRecordId: c.id })) };
  const plan = planLimpieza(estado);
  assert.equal(plan.copias, 2); assert.equal(plan.aRevisar, 2);
  const r = aplicarLimpieza(estado, "L1", "2026-12-21T12:00:00Z");
  assert.equal(r.prospectos.length, estado.prospectos.length);               // nada se borra
  const vivos = r.prospectos.filter((c: any) => !c.eliminado);
  assert.equal(vivos.length, estado.prospectos.length - 2);
  const ana = vivos.find((c: any) => /ana/i.test(c.nombre));
  assert.deepEqual([ana.notas, ana.historial, ana.cuenta, ana.estado], [[nota], [h], "RP-1", "naranja"]);
  assert.equal(r.agregados, estado.agregados);
  assert.equal(planLimpieza(r).copias, 0);
  // un aparato con la copia vieja en caché no la resucita
  assert.equal(mergeBase(estado.prospectos, r.prospectos).filter((c: any) => !c.eliminado).length, vivos.length);
  assert.equal(deshacerLimpieza(r, "L1", "2026-12-22").prospectos.filter((c: any) => !c.eliminado).length, estado.prospectos.length);
});

test("Recuperación: aparato con la base inflada en caché y la nube a medias", async () => {
  const base = lote(3900), nuevos = lote(4990);
  const inflada = [...nuevos, ...base, ...[...base, ...nuevos].slice(0, 7277).map((c) => ({ ...c, id: genId() }))];
  const nube = new Nube(); nube.docs = { ...viejos("prospectos", base), sec_prospectos_2: nuevos.slice(0, 1500) };
  const a = new Aparato(nube, { prospectos: inflada }); await asentar(nube);
  assert.equal(a.fallas.length, 0);
  assert.equal(unirDocs(nube.docs).prospectos.length, 16167); assert.ok(nube.intentos <= 10);
  a.editar((s) => aplicarLimpieza(s, "L", "2026-12-21T12:00:00Z")); await asentar(nube);
  const vivos = unirDocs(nube.docs).prospectos.filter((c: any) => !c.eliminado);
  assert.equal(vivos.length, 8890); assert.equal(tels(vivos), 8890);
  // vaciado de espacio: importar los 13,115 que faltan sigue cabiendo
  a.editar(importar(lote(13115))); await asentar(nube);
  assert.equal(a.fallas.length, 0); assert.equal(unirDocs(nube.docs).prospectos.length, 16167 + 13115);
});
