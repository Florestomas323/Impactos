// ═══ PUENTE HY-CITE — PORTAL REAL SOLO TOMAS (lógica sin HTTP) ══════════════════
// Probada en tests/puenteCore.test.mjs. Los handlers de /api/hycite/* solo
// conectan esto con Vercel y firebase-admin.
//
// Reglas que este archivo hace cumplir:
//  1. Apagado por defecto: si IMPACTOS_PUENTE_HABILITADO no es exactamente
//     "true", no se verifica nada ni se llama al puente.
//  2. Solo GET, solo rutas de esta lista (no hay proxy genérico).
//  3. Fallo cerrado: cualquier respuesta rara => "puente_no_disponible", nunca
//     datos inventados ni de otro tenant.
//  4. Solo se acepta portalReal=true y mock=false (cuenta de Tomas,
//     solo lectura, sesión cifrada en el puente; sin contraseña/OTP).
//  5. "Hoy" se calcula en America/Chicago, en el servidor.
//  6. Ni la URL, ni el token, ni nombres de clientes van a los logs.


export const ZONA = "America/Chicago";
export const VERSION_CONTRATO = "v1";


// Recursos permitidos. Fase 1: solo Súper Admin y Distribuidor (titular).
// Telemarketing queda fuera hasta definir visibilidad por asignación.
export const RECURSOS = {
  health: { ruta: null, roles: ["super_admin", "distribuidor"] },
  cumpleanos: { ruta: "cumpleanos", roles: ["super_admin", "distribuidor"] },
  "pagos-diarios": { ruta: "pagos-diarios", roles: ["super_admin", "distribuidor"] },
};


const TENANT_RE = /^[a-z0-9][a-z0-9_-]{1,40}$/; // mismo formato que appId
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FECHA_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DIAMES_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ESTADOS_PAGO = ["recibido", "pendiente", "rechazado"];
const MAX_ITEMS = 500;
const MAX_BYTES = 1_000_000;
const HEALTH_CACHE_MS = 30_000;


// ── Configuración (solo variables de servidor; nunca VITE_*) ────────────────
export function leerConfig(env = {}) {
  const habilitado = env.IMPACTOS_PUENTE_HABILITADO === "true";
  const url = String(env.IMPACTOS_PUENTE_URL || "").trim().replace(/\/+$/, "");
  const token = String(env.IMPACTOS_PUENTE_TOKEN || "").trim();
  const t = Number(env.IMPACTOS_PUENTE_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(t) && t > 0 ? Math.min(Math.max(t, 100), 8000) : 8000;
  return { habilitado, url, token, timeoutMs, configurado: !!token && urlPermitida(url) };
}


// https obligatorio; http solo para localhost (pruebas locales del puente).
export function urlPermitida(url) {
  try {
    const u = new URL(url);
    if (u.username || u.password || u.search || u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
  } catch { return false; }
}


// ── Fecha local de Texas ────────────────────────────────────────────────────
export function fechaChicago(date) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const g = (k) => p.find((x) => x.type === k).value;
  return `${g("year")}-${g("month")}-${g("day")}`;
}
const esBisiesto = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
