// GET /api/hycite/{clientes,cobranza,ventas,compras,productos} — ver api/_lib/puenteCore.js
// Una sola función para las lecturas nuevas (límite de funciones de Vercel).
// Solo recursos de la lista; cualquier otro nombre responde 404 sin tocar Firebase ni el puente.
import { crearHandler } from "../_lib/hyciteHandler.js";
import { RECURSOS_LISTA } from "../_lib/puenteCore.js";
const handlers = Object.fromEntries(RECURSOS_LISTA.map((r) => [r, crearHandler(r)]));
export default function handler(req, res) {
  const r = String(req.query?.recurso || "");
  const h = Object.hasOwn(handlers, r) ? handlers[r] : null;
  if (!h) { res.setHeader("Cache-Control", "no-store"); return res.status(404).json({ ok: false, estado: "recurso_desconocido" }); }
  return h(req, res);
}
