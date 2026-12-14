// Cliente de /api/hycite/* (portal real, solo Tomas, solo lectura).
// El navegador nunca habla con el puente: solo con el proxy en Vercel.
export type EstadoHycite = "ok" | "integracion_no_activada" | "puente_no_configurado" | "puente_no_disponible" | "puente_bloqueado" | "sin_sesion" | "sin_permiso" | "error_red";
export type RecursoHycite = "health" | "cumpleanos" | "pagos-diarios";
export interface CumpleHycite { clienteId: string; nombre: string; diaMes: string }
export interface PagoHycite { pagoId: string; clienteId: string; nombre: string; montoCentavos: number; moneda: "USD"; fecha: string; estado: "recibido" | "pendiente" | "rechazado" }
export interface RespHycite<T> { ok: boolean; estado: EstadoHycite; fuente?: "portal_real"; fecha?: string; zonaHoraria?: string; items?: T[]; totalRecibidoCentavos?: number }
const CONOCIDOS: EstadoHycite[] = ["ok","integracion_no_activada","puente_no_configurado","puente_no_disponible","puente_bloqueado","sin_sesion","sin_permiso","error_red"];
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
  integracion_no_activada: "Integración con la oficina virtual no activada.",
  puente_no_configurado: "Integración no configurada en este entorno.",
  puente_no_disponible: "Portal no disponible o sesión por vincular. Inténtalo más tarde.",
  puente_bloqueado: "Integración detenida por seguridad. Avísale al administrador.",
  sin_sesion: "Tu sesión expiró. Vuelve a entrar.",
  sin_permiso: "Tu rol no tiene acceso a esta sección.",
  error_red: "Sin conexión con el servidor.",
};
export function formatoUSD(centavos: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(centavos / 100);
}
