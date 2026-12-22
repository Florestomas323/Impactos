// Firestore en memoria (API de firebase-admin) que RECHAZA lo mismo que el real:
// 1 MiB por documento, 40,000 entradas de índice, 500 escrituras por batch y create sobre algo que ya existe.
import { bytesDocumento, entradasIndice, TOPE_DOC, TOPE_INDICES } from "../scripts/lib/migrador.mjs";
export function dbConLimites() {
  const data = new Map(); const st = { commits: 0, lecturas: 0, escrituras: 0, maxIndices: 0, fallar: () => false, trasCommit: () => false };
  const clon = (x) => JSON.parse(JSON.stringify(x));
  const revisar = (p, v) => {
    const n = entradasIndice(v), b = bytesDocumento(p, v); st.maxIndices = Math.max(st.maxIndices, n);
    if (b > TOPE_DOC) throw new Error(`INVALID_ARGUMENT: ${p} pesa ${b}`);
    if (n > TOPE_INDICES) throw new Error(`INVALID_ARGUMENT: too many index entries (${n}) en ${p}`);
  };
  const snap = (r) => { st.lecturas++; return { id: r.id, ref: r, exists: data.has(r.path), data: () => clon(data.get(r.path)) }; };
  const aplicar = (ops) => {
    if (ops.length > 500) throw new Error("INVALID_ARGUMENT: más de 500 escrituras");
    const listo = ops.map(([k, r, v, o]) => {
      if (k === "create" && data.has(r.path)) throw new Error("ALREADY_EXISTS: " + r.path);
      const f = o?.merge ? { ...(data.get(r.path) || {}), ...clon(v) } : clon(v); revisar(r.path, f); return [r.path, f];
    });
    listo.forEach(([p, f]) => data.set(p, f)); st.escrituras += ops.length;
  };
  const doc = (path) => { const r = { path, id: path.split("/").pop(), collection: (n) => col(`${path}/${n}`), get: async () => snap(r), set: async (v, o) => aplicar([["set", r, v, o]]), create: async (v) => aplicar([["create", r, v]]) }; return r; };
  const col = (path) => ({ doc: (id) => doc(`${path}/${id}`) });
  return {
    data, st, collection: col,
    getAll: async (...a) => a.filter((r) => r.path).map(snap),
    batch: () => { const ops = []; return { create: (r, v) => ops.push(["create", r, v]), set: (r, v, o) => ops.push(["set", r, v, o]), commit: async () => {
      const n = ++st.commits; if (st.fallar(n)) throw new Error("UNAVAILABLE"); aplicar(ops); if (st.trasCommit(n)) throw new Error("DEADLINE_EXCEEDED"); } }; },
  };
}
