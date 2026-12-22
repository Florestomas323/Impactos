// Listas grandes (2026-12-21): con 31,361 registros Safari cerraba la página en el iPhone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { asignacionDesdeDocs, bytesDoc, partirEstado, unirDocs } from "../src/services/fragmentos";
import { firmaDoc, jsonCanonico, mismoContenido } from "../src/services/huellas";
import { mergeBase } from "../src/services/sincronizacion";
import { crearGuardado } from "../src/services/guardado";
import { crearCacheLocal } from "../src/services/cacheLocal";

const reg = (i: number, extra: any = {}) => ({ id: `mfx${i.toString(36)}-${i}-a`, nombre: "Persona Ñ " + i, telefono: String(2540000000 + i), notas: [], historial: [{ id: "h" + i, fecha: "2026-12-01" }], estado: "sin_estado", eliminado: false, actualizado: "", ...extra });
const lote = (n: number, desde = 0) => Array.from({ length: n }, (_, i) => reg(desde + i));
const clon = (x: any) => JSON.parse(JSON.stringify(x));
const alReves = (x: any): any => Array.isArray(x) ? x.map(alReves) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).reverse().map(([k, v]) => [k, alReves(v)])) : x;

test("La firma coincide exactamente cuando coincide el contenido (sin importar el orden de las claves)", () => {
  const l = lote(300);
  assert.equal(firmaDoc(l).h, firmaDoc(alReves(clon(l))).h);
  assert.equal(firmaDoc([{ a: 1, b: undefined }]).h, firmaDoc([{ a: 1 }]).h);
  const variantes = [l.slice(1), [...l].reverse(), [...l, l[0]], l.map((c, i) => (i === 7 ? { ...c, estado: "rojo" } : c)), l.map((c, i) => (i === 7 ? { ...c, notas: [{ texto: "x" }] } : c)), {}, []];
  const firmas = new Set([l, ...variantes].map((v) => firmaDoc(v).h));
  assert.equal(firmas.size, variantes.length + 1);
});

test("31,361 registros: una sola copia en memoria, conteo exacto y abrir no escribe nada", async () => {
  const datos = { prospectos: lote(21601), agregados: lote(7600, 30000), distribucion: lote(2160, 50000) };
  const nube = clon(partirEstado(datos).docs);
  let escritos: any[] = [];
  const g = crearGuardado({ escribir: async (d) => { escritos.push(...d); }, alFallar: (f) => assert.fail(f.tipo) });
  const p: any = unirDocs(g.recibir(clon(nube))!);
  const copiaVieja = clon(datos);                                     // lo que tenía guardado el teléfono
  const estado: any = Object.fromEntries(Object.keys(datos).map((s) => [s, mergeBase((copiaVieja as any)[s], p[s])]));
  assert.deepEqual([estado.prospectos.length, estado.agregados.length, estado.distribucion.length], [21601, 7600, 2160]);
  estado.prospectos.forEach((c: any, i: number) => { if (c !== p.prospectos[i]) assert.fail("copia de más en " + i); });
  g.guardar(estado, false); await g.espera();
  assert.equal(escritos.length, 0);
  // editar uno: se escribe solo su fragmento, completo y con el cambio
  const id = estado.prospectos[15000].id;
  g.guardar({ ...estado, prospectos: estado.prospectos.map((c: any) => (c.id === id ? { ...c, estado: "rojo", vacio: undefined } : c)) }, true); await g.espera();
  assert.equal(escritos.length, 1);
  const [doc, payload] = escritos[0];
  assert.equal(payload.length, nube[doc].length);
  assert.deepEqual(payload.filter((c: any) => c.estado === "rojo").map((c: any) => c.id), [id]);
  assert.ok(!JSON.stringify(Object.keys(payload.find((c: any) => c.id === id))).includes("vacio"));
});

test("El reparto y el formato guardado no cambian: leer y volver a partir da los mismos documentos", () => {
  const nube = clon(partirEstado({ prospectos: lote(9000) }).docs);
  const otra = partirEstado({ prospectos: unirDocs(clon(nube)).prospectos }, asignacionDesdeDocs(nube)).docs;
  Object.keys(nube).forEach((id) => { assert.equal(jsonCanonico(otra[id]), jsonCanonico(nube[id]), id); assert.equal(bytesDoc(otra[id]), bytesDoc(nube[id], false)); });
});

test("mergeBase: un cambio de otro aparato entra, y lo escrito aquí no se pierde", () => {
  const base = lote(5), rem = clon(base), loc = clon(base);
  rem[1].estado = "verde"; loc[2].historial.push({ id: "nuevo", fecha: "2026-12-20" });
  const r = mergeBase(loc, rem);
  assert.equal(r[1].estado, "verde"); assert.equal(r[2].historial.length, 2); assert.equal(r[0], rem[0]);
  assert.ok(!mismoContenido(r[2], rem[2]));
});

test("Copia local: varios cambios seguidos se guardan una sola vez, con lo último", async () => {
  const guardado: any[] = []; const c = crearCacheLocal((e) => guardado.push(e), 20);
  c.programar(1); c.programar(2); c.programar(3);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(guardado, [3]);
  c.programar(4); c.ya(); c.ya();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(guardado, [3, 4]);
});
