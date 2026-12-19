// Cliente de /api/hycite/* (portal real, solo Tomas, solo lectura).
// El navegador nunca habla con el puente: solo con el proxy en Vercel.
export type EstadoHycite = "ok" | "datos_en_preparacion" | "reporte_no_disponible" | "sesion_portal_vencida" | "integracion_no_activada" | "puente_no_configurado" | "puente_no_disponible" | "puente_bloqueado" | "sin_sesion" | "sin_permiso" | "error_red";
export type RecursoHycite = "health" | "cumpleanos" | "pagos-diarios" | "clientes" | "cobranza" | "ventas" | "compras" | "productos";
export interface ClienteHycite { clienteId: string; nombre: string; saldoCentavos: number | null; ultimoPedido: string | null; moroso: number | string | null; nivel: string | null; emprendedor: string | null; estado: string | null }
export interface VentaHycite { ordenId: string; volumenCentavos: number; fechaOrden: string | null; fechaProceso: string | null; clienteId: string | null; distribuidor: string | null; emprendedor: string | null; reclutador: string | null }
export interface CompraHycite { compraId: string; distribuidor: string; nombre: string; actualCentavos: number; anteriorCentavos: number | null; variacion: string | null }
export interface ProductoHycite { productoId: string; cliente: string; articulos: string; fecha: string | null }
/** Búsqueda local (sin llamar al portal): por nombre o número, sin acentos ni mayúsculas. */
export const normaliza = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export function buscarClientes(clientes: ClienteHycite[], q: string, max = 30): ClienteHycite[] {
  const t = normaliza(q).split(/\s+/).filter(Boolean);
  if (!t.length) return [];
  return clientes.filter((c) => { const h = normaliza(c.nombre + " " + c.clienteId); return t.every((x) => h.includes(x)); }).slice(0, max);
}
export function productosDe(productos: ProductoHycite[], c: ClienteHycite): ProductoHycite[] {
  const n = normaliza(c.nombre);
  return productos.filter((p) => { const h = normaliza(p.cliente); return h.includes(normaliza(c.clienteId)) || (n.length > 3 && (h.includes(n) || n.includes(h))); });
}
export function sumaPor<T>(items: T[], clave: (x: T) => string, valor: (x: T) => number) {
  const m = new Map<string, { clave: string; total: number; n: number }>();
  for (const it of items) { const k = clave(it) || "Sin dato"; const e = m.get(k) || { clave: k, total: 0, n: 0 }; e.total += valor(it); e.n++; m.set(k, e); }
  return [...m.values()].sort((a, b) => b.total - a.total);
}
export interface CumpleHycite { clienteId: string; nombre: string; diaMes: string }
export interface PagoHycite { pagoId: string; clienteId: string; nombre: string; montoCentavos: number; moneda: "USD"; fecha: string; estado: "recibido" | "pendiente" | "rechazado" }
export interface RespHycite<T> { ok: boolean; estado: EstadoHycite; fuente?: "portal_real"; fecha?: string; zonaHoraria?: string; items?: T[]; totalRecibidoCentavos?: number; actualizadoEn?: string }
const CONOCIDOS: EstadoHycite[] = ["ok","datos_en_preparacion","reporte_no_disponible","sesion_portal_vencida","integracion_no_activada","puente_no_configurado","puente_no_disponible","puente_bloqueado","sin_sesion","sin_permiso","error_red"];
export async function pedirHycite<T>(getIdToken: () => Promise<string>, recurso: RecursoHycite): Promise<RespHycite<T>> {
  let token = "";
  try { token = await getIdToken(); } catch { return { ok: false, estado: "sin_sesion" }; }
  try {
    const r = await fetch("/api/hycite/" + recurso, { method: "GET", headers: { Authorization: "Bearer " + token }, cache: "no-store" });
    const j: any = await r.json().catch(() => null);
    const estado: EstadoHycite = j && CONOCIDOS.includes(j.estado) ? j.estado : "puente_no_disponible";
    if (!r.ok || estado !== "ok" || j.ok !== true || j.fuente !== "portal_real") return { ok: false, estado: estado === "ok" ? "puente_no_disponible" : estado };
    if (recurso !== "health" && !Array.isArray(j.items)) return { ok: false, estado: "puente_no_disponible" };
    return j as RespHycite<T>;
  } catch { return { ok: false, estado: "error_red" }; }
}
export const MENSAJE_ESTADO: Record<EstadoHycite, string> = {
  ok: "",
  datos_en_preparacion: "El puente está leyendo los reportes del portal. Toca «Actualizar» en un minuto.",
  reporte_no_disponible: "El portal no entregó este reporte en la última lectura. Se reintenta solo; toca «Actualizar» más tarde.",
  sesion_portal_vencida: "La conexión con la oficina virtual venció. Toca «Conectar oficina virtual» para conectarla de nuevo.",
  integracion_no_activada: "Integración con la oficina virtual no activada.",
  puente_no_configurado: "Integración no configurada en este entorno.",
  puente_no_disponible: "El puente no respondió. Inténtalo más tarde.",
  puente_bloqueado: "Integración detenida por seguridad. Avísale al administrador.",
  sin_sesion: "Tu sesión expiró. Vuelve a entrar.",
  sin_permiso: "Tu rol no tiene acceso a esta sección.",
  error_red: "Sin conexión con el servidor.",
};
export function formatoUSD(centavos: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(centavos / 100);
}
