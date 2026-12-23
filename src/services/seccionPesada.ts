// ═══ SECCIÓN PESADA (Prospección) ══════════════════════════════════════════
// Son 9 de cada 10 registros. Descargarla al abrir hacía que Safari cerrara la app en el
// iPhone. Ahora se baja por partes y solo al entrar a una pantalla que la necesita. El
// Inicio usa un RESUMEN: conteos + los pocos registros con actividad, que son los únicos
// que influyen en llamadas, ventas, seguimientos, incentivos y cartuchos.
import { firmaDoc, huella, jsonCanonico, bytesFirestore, mismoContenido } from "./huellas";
import { mergeClienteBase } from "./sincronizacion";

export const DOC_RESUMEN = "resumen_prospectos";   // sin "sec_": la versión anterior y el migrador lo ignoran
export const TOPE_RESUMEN = 800_000;
export type Resumen = { v: 1; total: number; vivos: number; sinEstado: number; porLlamar: number; porAgente: Record<string, number>; activos: any[] | null; frags: Record<string, string> };

const lleno = (v: any) => !!v && (typeof v !== "object" || Object.keys(v).length > 0);
export const esActivo = (c: any) => !!c && !c.eliminado && (lleno(c.historial) || !!c.venta || !!c.resultado || !!c.proximo_seguimiento || !!c.fecha_cumple || !!c.ultima_compra || !!c.ultimo_cartucho_meses);

// Se alimenta parte por parte: no hace falta tener la sección completa en memoria.
export function crearResumidor() {
  const r: Resumen = { v: 1, total: 0, vivos: 0, sinEstado: 0, porLlamar: 0, porAgente: {}, activos: [], frags: {} };
  return {
    sumar(lista: any) {
      (Array.isArray(lista) ? lista : []).forEach((c: any) => {
        if (!c || typeof c !== "object") return;
        r.total++;
        if (c.estado === "sin_estado") r.sinEstado++;
        if (c.eliminado) return;
        r.vivos++;
        if (c.estado === "sin_estado" || c.estado === "naranja") r.porLlamar++;
        if (c.asignado_a) r.porAgente[c.asignado_a] = (r.porAgente[c.asignado_a] || 0) + 1;
        if (esActivo(c)) { const { notas, observaciones, detalles, otrosDetalles, ...util } = c; r.activos!.push(util); }
      });
    },
    fin(frags: Record<string, string>): Resumen {
      const activos = bytesFirestore(r.activos, false) > TOPE_RESUMEN ? null : JSON.parse(JSON.stringify(r.activos));
      return { ...r, activos, frags };
    },
  };
}
export const resumir = (lista: any, frags: Record<string, string>) => { const s = crearResumidor(); s.sumar(lista); return s.fin(frags); };
export const firmaResumen = (r: any) => (r ? huella(jsonCanonico(r)) : "");
export const firmaParte = (payload: any) => firmaDoc(payload).h;

// ── Fusión de tres vías ────────────────────────────────────────────────────
// base = lo último que se vio en la nube; local = lo que hay en pantalla; remoto = lo nuevo.
// Lo que solo cambió un lado se respeta tal cual; si cambiaron los dos, notas e historial se
// unen y en los demás campos manda la edición más reciente.
export function fusionarTres(base: any[], local: any[], remoto: any[]): any[] {
  const mapa = (l: any[]) => { const m = new Map<string, any>(); (l || []).forEach((c) => { if (c && c.id != null) m.set(String(c.id), c); }); return m; };
  const B = mapa(base), L = mapa(local), R = mapa(remoto);
  const out: any[] = [];
  (remoto || []).forEach((r) => {
    if (!r || r.id == null) { out.push(r); return; }
    const l = L.get(String(r.id)), b = B.get(String(r.id));
    if (!l) { if (!(b && mismoContenido(b, r))) out.push(r); return; }      // borrado aquí y sin cambios allá → sigue borrado
    if (mismoContenido(l, r)) { out.push(r); return; }
    if (b && mismoContenido(b, r)) { out.push(l); return; }
    if (b && mismoContenido(b, l)) { out.push(r); return; }
    out.push(String(l.actualizado || "") > String(r.actualizado || "") ? mergeClienteBase(r, l) : mergeClienteBase(l, r));
  });
  const nuevos = (local || []).filter((l) => {
    if (!l || l.id == null || R.has(String(l.id))) return false;
    const b = B.get(String(l.id));
    return !b || !mismoContenido(b, l);                                     // nuevo aquí, o editado aquí y borrado allá
  });
  return nuevos.length ? [...nuevos, ...out] : out;
}

// ── Lectura por partes, siempre del servidor ───────────────────────────────
export async function leerPartes(col: any, idDoc: any, sec: string, alLlegar: (docs: Record<string, any>) => void | boolean, porVez = 3, pausa = 0) {
  let ultimo: any = null;
  for (;;) {
    let q = col.where(idDoc, ">=", `sec_${sec}_`).where(idDoc, "<", `sec_${sec}_~`).orderBy(idDoc).limit(porVez);
    if (ultimo) q = q.startAfter(ultimo);
    const qs = await q.get({ source: "server" });
    const docs: Record<string, any> = {};
    // Copia simple: los objetos que arma Firestore ocupan varias veces más.
    qs.forEach((d: any) => { ultimo = d.id; const p = d.data()?.payload; if (p !== undefined) docs[d.id] = JSON.parse(JSON.stringify(p)); });
    if (alLlegar(docs) === false) return;
    if (qs.size < porVez) return;
    if (pausa) await new Promise((r) => setTimeout(r, pausa));   // deja que el teléfono libere la parte anterior
  }
}

// ── Lectura directa (API REST de Firestore) ────────────────────────────────
// El canal del SDK acumula en la memoria de Safari todo lo que baja. Con peticiones sueltas
// cada parte se libera al terminar. Mismas reglas de acceso: usa la sesión de la persona.
export function valorRest(v: any): any {
  if (!v || "nullValue" in v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(valorRest);
  if ("mapValue" in v) { const o: any = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach((k) => { o[k] = valorRest(f[k]); }); return o; }
  throw new Error("tipo no previsto: " + Object.keys(v)[0]);     // se usa el método normal
}
export async function leerPartesRest(op: { proyecto: string; coleccion: string; token: () => Promise<string>; traer?: typeof fetch }, sec: string, alLlegar: (docs: Record<string, any>) => void | boolean, pausa = 0) {
  const raiz = `projects/${op.proyecto}/databases/(default)/documents`, ref = (id: string) => ({ referenceValue: `${raiz}/${op.coleccion}/${id}` });
  const campo = { fieldPath: "__name__" }, filtro = (o: string, id: string) => ({ fieldFilter: { field: campo, op: o, value: ref(id) } });
  let ultimo = "";
  for (;;) {
    const structuredQuery: any = {
      from: [{ collectionId: op.coleccion }], orderBy: [{ field: campo, direction: "ASCENDING" }], limit: 1,
      where: { compositeFilter: { op: "AND", filters: [filtro("GREATER_THAN_OR_EQUAL", `sec_${sec}_`), filtro("LESS_THAN", `sec_${sec}_~`)] } },
      ...(ultimo ? { startAt: { values: [ref(ultimo)], before: false } } : {}),
    };
    const r = await (op.traer || fetch)(`https://firestore.googleapis.com/v1/${raiz}:runQuery`, { method: "POST", headers: { Authorization: "Bearer " + (await op.token()), "Content-Type": "application/json" }, body: JSON.stringify({ structuredQuery }) });
    if (!r.ok) throw new Error("lectura directa: " + r.status);
    const doc = ((await r.json()) as any[]).find((x) => x.document)?.document;
    if (!doc) return;
    ultimo = doc.name.split("/").pop();
    if (doc.fields?.payload && alLlegar({ [ultimo]: valorRest(doc.fields.payload) }) === false) return;
    if (pausa) await new Promise((s) => setTimeout(s, pausa));
  }
}
