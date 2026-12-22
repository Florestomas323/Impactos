// ═══ FRAGMENTOS: cómo se reparte el estado en documentos de Firestore ══════
// Cada sección pesada vive en sec_<seccion>_<n>, con { payload } por documento.
//
// Reglas (corrigen la duplicación de Prospección del 2026-12-21):
//  1. Se parte por TAMAÑO EN BYTES, no por cantidad. Un fragmento lleno abre el
//     siguiente (6, 7, 8…): el número de fragmentos ya no es fijo.
//  2. Cada registro se QUEDA en su fragmento. Antes, agregar un registro corría
//     todas las fronteras y reescribía los cinco documentos; si uno fallaba, la
//     nube quedaba con el mismo registro en dos fragmentos.
//  3. Guardar dos veces lo mismo produce exactamente los mismos documentos.
import { bytesFirestore, bytesTexto, jsonCanonico } from "./huellas";
import { resolverRepetidos, resolverRepetidosSimples } from "./sincronizacion";
export { bytesFirestore, jsonCanonico };

export const DOC_MISC = "sec_misc";
export const SECCIONES_FRAG = ["agregados", "referidos", "prospectos", "distribucion", "cobranza", "docsSocios", "appts"];
export const SECCIONES_1 = ["reclutamiento"];
const SECCIONES_CLIENTES = ["agregados", "referidos", "prospectos", "distribucion"];
export const FRAG_MIN = 5;                    // los cinco de siempre existen siempre

// Firestore admite 1,048,576 bytes por documento.
export const TOPE_FIRESTORE = 1_048_576;
export const TOPE_ENVIO = 1_000_000;          // por encima de esto ni se intenta enviar
export const TOPE_FRAG = 900_000;             // un registro ya ubicado se queda hasta aquí
export const LLENADO_FRAG = 700_000;          // los nuevos solo entran hasta aquí (deja aire para notas e historial)

// Documento completo: nombre (colección + id) + campo "payload" + 32 fijos, con holgura.
const BASE_DOC = 200;
export const bytesDoc = (payload: any, cache = true) => BASE_DOC + bytesFirestore(payload, cache);

// ── Asignación: en qué fragmento vive cada registro ────────────────────────
export type AsignacionSeccion = { max: number; de: Map<string, number> };
export type Asignacion = Record<string, AsignacionSeccion>;
type Item = { clave: string; valor: any; bytes: number };

const claveDe = (x: any) => (x && typeof x === "object" && x.id !== undefined && x.id !== null && x.id !== "" ? "i:" + x.id : "j:" + jsonCanonico(x));
function itemsDe(v: any): Item[] {
  if (Array.isArray(v)) return v.map((x) => ({ clave: claveDe(x), valor: x, bytes: bytesFirestore(x) }));
  return Object.keys(v || {}).sort().filter((k) => v[k] !== undefined)
    .map((k) => ({ clave: "k:" + k, valor: v[k], bytes: bytesTexto(k) + 1 + bytesFirestore(v[k], false) }));
}

// ¿El contenido de este documento son registros inmutables (se puede usar la caché)?
export const conCache = (id: string) => { const p = parseIdDoc(id); return !!p && p.sec !== "cobranza" && p.sec !== "docsSocios"; };
export function parseIdDoc(id: string): { sec: string; n: number } | null {
  const m = id.match(/^sec_(.+)_(\d+)$/);
  return m && SECCIONES_FRAG.includes(m[1]) ? { sec: m[1], n: parseInt(m[2], 10) } : null;
}
// Orden de lectura: primero los fragmentos nuevos (6 en adelante, del último al primero)
// y luego 1…5. Así lo recién agregado sigue apareciendo arriba, como siempre.
export function ordenFragmentos(max: number): number[] {
  const out: number[] = [];
  for (let n = max; n > FRAG_MIN; n--) out.push(n);
  for (let n = 1; n <= FRAG_MIN; n++) out.push(n);
  return out;
}

// Reconstruye la asignación a partir de lo que hay en la nube.
export function asignacionDesdeDocs(mapa: Record<string, any>): Asignacion {
  const out: Asignacion = {};
  const docs = Object.keys(mapa).map((id) => ({ id, p: parseIdDoc(id) })).filter((x) => x.p);
  docs.forEach(({ p }) => {
    const a = (out[p!.sec] = out[p!.sec] || { max: FRAG_MIN, de: new Map() });
    a.max = Math.max(a.max, p!.n);
  });
  Object.keys(out).forEach((sec) => ordenFragmentos(out[sec].max).forEach((n) => {
    const payload = mapa["sec_" + sec + "_" + n];
    const v = sec === "cobranza" ? payload?.clientesData : payload;
    if (v && typeof v === "object") itemsDe(v).forEach(({ clave }) => { if (!out[sec].de.has(clave)) out[sec].de.set(clave, n); });
  }));
  return out;
}

// Coloca los registros en fragmentos. `reserva` = bytes fijos del fragmento 1.
function repartir(items: Item[], previa: AsignacionSeccion | undefined, reserva: number): { frags: Map<number, Item[]>; asig: AsignacionSeccion } {
  let max = Math.max(FRAG_MIN, previa?.max || 0);
  const peso = new Map<number, number>();
  for (let n = 1; n <= max; n++) peso.set(n, BASE_DOC + (n === 1 ? reserva : 0));
  const destino: number[] = new Array(items.length).fill(0);
  // 1) Lo que ya tiene lugar se queda, mientras quepa.
  items.forEach((it, i) => {
    const n = previa?.de.get(it.clave);
    if (!n || peso.get(n)! + it.bytes > TOPE_FRAG) return;
    destino[i] = n; peso.set(n, peso.get(n)! + it.bytes);
  });
  // 2) Lo nuevo y lo que se desbordó va al primer fragmento con espacio; si no hay, se abre otro.
  let orden = ordenFragmentos(max);
  items.forEach((it, i) => {
    if (destino[i]) return;
    let n = orden.find((k) => peso.get(k)! + it.bytes <= LLENADO_FRAG);
    if (!n) { n = ++max; peso.set(n, BASE_DOC); orden = ordenFragmentos(max); }
    destino[i] = n; peso.set(n, peso.get(n)! + it.bytes);
  });
  const frags = new Map<number, Item[]>();
  for (let n = 1; n <= max; n++) frags.set(n, []);
  const de = new Map<string, number>();
  items.forEach((it, i) => { frags.get(destino[i])!.push(it); if (!de.has(it.clave)) de.set(it.clave, destino[i]); });
  return { frags, asig: { max, de } };
}

// Reparte el estado completo. GENÉRICO sobre las claves: ninguna puede perderse.
export function partirEstado(estado: any, previa: Asignacion = {}): { docs: Record<string, any>; asignacion: Asignacion } {
  const docs: Record<string, any> = {}, misc: Record<string, any> = {};
  const asignacion: Asignacion = { ...previa };
  Object.keys(estado || {}).forEach((k) => {
    if (k === "cobranza") {
      // Los clientes se fragmentan; el resto (cfg, meses, recurrentes…) viaja en el 1.
      const { clientesData, ...resto } = estado.cobranza || {};
      const { frags, asig } = repartir(itemsDe(clientesData || {}), previa[k], bytesFirestore(resto, false));
      asignacion[k] = asig;
      frags.forEach((its, n) => {
        const base: any = n === 1 ? { ...resto } : {};
        if (clientesData !== undefined) base.clientesData = Object.fromEntries(its.map((i) => [i.clave.slice(2), i.valor]));
        docs["sec_cobranza_" + n] = base;
      });
    } else if (SECCIONES_FRAG.includes(k)) {
      const lista = Array.isArray(estado[k]);
      const { frags, asig } = repartir(itemsDe(estado[k]), previa[k], 0);
      asignacion[k] = asig;
      frags.forEach((its, n) => {
        docs["sec_" + k + "_" + n] = lista ? its.map((i) => i.valor) : Object.fromEntries(its.map((i) => [i.clave.slice(2), i.valor]));
      });
    } else if (SECCIONES_1.includes(k)) docs["sec_" + k] = estado[k];
    else misc[k] = estado[k];
  });
  docs[DOC_MISC] = misc;
  return { docs, asignacion };
}

// Une los documentos de vuelta. Si un registro aparece en dos fragmentos (un guardado
// que quedó a medias), sale UNA sola vez: nunca se convierte en otro cliente.
export function unirDocs(mapa: Record<string, any>): Record<string, any> {
  const estado: Record<string, any> = { ...(mapa[DOC_MISC] || {}) };
  SECCIONES_1.forEach((s) => { if (mapa["sec_" + s] !== undefined) estado[s] = mapa["sec_" + s]; });
  SECCIONES_FRAG.forEach((s) => {
    let max = FRAG_MIN;
    Object.keys(mapa).forEach((id) => { const p = parseIdDoc(id); if (p && p.sec === s) max = Math.max(max, p.n); });
    const frags = ordenFragmentos(max).map((n) => ({ n, v: mapa["sec_" + s + "_" + n] })).filter((f) => f.v !== undefined);
    if (!frags.length) return;
    if (s === "cobranza") {
      const cb: any = {}, clientes: any = {}; let tuvoCD = false;
      frags.forEach(({ n, v }) => Object.keys(v || {}).forEach((kk) => {
        if (kk === "clientesData") {
          tuvoCD = true;
          Object.entries<any>(v[kk] || {}).forEach(([id, c]) => {
            if (!clientes[id] || (+c?._t || 0) > (+clientes[id]?._t || 0)) clientes[id] = c;
          });
        } else if (n === 1) cb[kk] = v[kk];
      }));
      if (tuvoCD) cb.clientesData = clientes;
      estado.cobranza = cb;
    } else if (frags.every((f) => Array.isArray(f.v))) {
      const todo = frags.flatMap((f) => f.v);
      estado[s] = SECCIONES_CLIENTES.includes(s) ? resolverRepetidos(todo) : resolverRepetidosSimples(todo);
    } else estado[s] = Object.assign({}, ...frags.map((f) => f.v));
  });
  return estado;
}
