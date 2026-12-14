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
  const emailPermitido = String(env.IMPACTOS_HYCITE_EMAIL_PERMITIDO || "").trim().toLowerCase();   return { habilitado, url, token, timeoutMs, emailPermitido, configurado: !!token && !!emailPermitido && urlPermitida(url) };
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
  return g("year") + "-" + g("month") + "-" + g("day");
}
const esBisiesto = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export function diaMesValidoPara(diaMes, fecha) {
  const md = fecha.slice(5);
  if (diaMes === md) return true;
  return md === "02-28" && diaMes === "02-29" && !esBisiesto(Number(fecha.slice(0, 4)));
}
const txt = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
export function validarSobre(j) {
  if (!j || typeof j !== "object" || Array.isArray(j)) return { invalido: true, motivo: "forma" };
  if (j.mock !== false || j.portalReal !== true) return { bloqueado: true, motivo: "no_portal_real" };
  if (j.ok !== true) return { invalido: true, motivo: "ok_false" };
  return { ok: true };
}
export function validarHealth(j) { return validarSobre(j); }
function validarDatos(j, { tenantId, fecha }) {
  const s = validarSobre(j);
  if (!s.ok) return s;
  if (j.tenantId !== tenantId) return { invalido: true, motivo: "otro_tenant" };
  if (j.fecha !== fecha) return { invalido: true, motivo: "otra_fecha" };
  if (j.zonaHoraria !== ZONA) return { invalido: true, motivo: "zona" };
  if (!Array.isArray(j.items) || j.items.length > MAX_ITEMS) return { invalido: true, motivo: "items" };
  return { ok: true };
}
export function validarCumpleanos(j, ctx) {
  const v = validarDatos(j, ctx);
  if (!v.ok) return v;
  const items = [];
  for (const it of j.items) {
    if (!it || !ID_RE.test(it.clienteId) || !txt(it.nombre, 120) || !DIAMES_RE.test(it.diaMes)) return { invalido: true, motivo: "item" };
    // Cumpleaños del MES actual completo, no solo hoy.
    if (it.diaMes.slice(0,2) !== ctx.fecha.slice(5,7)) return { invalido: true, motivo: "item_fecha" };
    if (it.tenantId !== undefined && it.tenantId !== ctx.tenantId) return { invalido: true, motivo: "otro_tenant" };
    items.push({ clienteId: it.clienteId, nombre: it.nombre.trim(), diaMes: it.diaMes });
  }
  items.sort((a,b) => a.diaMes.localeCompare(b.diaMes) || a.nombre.localeCompare(b.nombre));
  return { ok: true, datos: { items } };
}
export function validarPagos(j, ctx) {
  const v = validarDatos(j, ctx);
  if (!v.ok) return v;
  const items = [];
  let totalRecibidoCentavos = 0;
  for (const it of j.items) {
    const okMonto = Number.isInteger(it?.montoCentavos) && it.montoCentavos >= 0 && it.montoCentavos <= 10_000_000;
    if (!it || !ID_RE.test(it.pagoId) || !ID_RE.test(it.clienteId) || !txt(it.nombre, 120) || !okMonto
      || it.moneda !== "USD" || it.fecha !== ctx.fecha || !ESTADOS_PAGO.includes(it.estado)) return { invalido: true, motivo: "item" };
    if (it.tenantId !== undefined && it.tenantId !== ctx.tenantId) return { invalido: true, motivo: "otro_tenant" };
    if (it.estado === "recibido") totalRecibidoCentavos += it.montoCentavos;
    items.push({ pagoId: it.pagoId, clienteId: it.clienteId, nombre: it.nombre.trim(), montoCentavos: it.montoCentavos, moneda: "USD", fecha: it.fecha, estado: it.estado });
  }
  return { ok: true, datos: { items, totalRecibidoCentavos } };
}
export async function pedirPuente(cfg, ruta, fetchImpl) {
  for (let intento = 1; intento <= 2; intento++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
    try {
      const r = await fetchImpl(cfg.url + ruta, {
        method: "GET",
        headers: { Authorization: "Bearer " + cfg.token, Accept: "application/json" },
        signal: ctrl.signal,
        redirect: "error",
      });
      if (r.status >= 500) { if (intento === 1) continue; return { fallo: "http_5xx" }; }
      if (r.status !== 200) return { fallo: "http_" + r.status };
      const texto = await r.text();
      if (texto.length > MAX_BYTES) return { fallo: "muy_grande" };
      try { return { ok: true, json: JSON.parse(texto) }; } catch { return { fallo: "json_invalido" }; }
    } catch {
      if (ctrl.signal.aborted) return { fallo: "timeout" };
      if (intento === 1) continue;
      return { fallo: "red" };
    } finally { clearTimeout(timer); }
  }
  return { fallo: "red" };
}
let healthOkHasta = 0;
export function _resetHealthCache() { healthOkHasta = 0; }
async function comprobarHealth(cfg, deps) {
  const ahora = deps.now().getTime();
  if (ahora < healthOkHasta) return { ok: true };
  const r = await pedirPuente(cfg, "/health", deps.fetch);
  if (!r.ok) return { fallo: r.fallo };
  const v = validarHealth(r.json);
  if (v.ok) healthOkHasta = ahora + HEALTH_CACHE_MS;
  return v;
}
export async function cargarLlamante(authorization, deps) {
  const m = String(authorization || "").match(/^Bearer (.+)$/);
  if (!m) return { status: 401, estado: "sin_sesion" };
  let uid;
  let email = "";   try { const dec = await deps.verifyIdToken(m[1]); uid = dec.uid; email = String(dec.email || "").toLowerCase(); } catch { return { status: 401, estado: "sin_sesion" }; }
  const u = await deps.leerUsuario(uid).catch(() => null);
  if (!u || u.status !== "active") return { status: 403, estado: "sin_permiso" };
  return { caller: { uid, role: u.role, appId: u.appId, email: email || String(u.email || "").toLowerCase() } };
}
const respuesta = (status, body) => ({ status, body });
const ESTADO_HTTP = { timeout: 504 };
export async function atender(recurso, { method, authorization, env, deps }) {
  const t0 = deps.now().getTime();
  const log = (estado, motivo) => deps.log({ fuente: "hycite", recurso, estado, motivo: motivo || null, ms: deps.now().getTime() - t0 });
  const cfg = leerConfig(env);
  if (!cfg.habilitado) return respuesta(503, { ok: false, estado: "integracion_no_activada" });
  if (method !== "GET") return respuesta(405, { ok: false, estado: "metodo_no_permitido" });
  const def = RECURSOS[recurso];
  if (!def) return respuesta(404, { ok: false, estado: "recurso_desconocido" });
  if (!cfg.configurado) { log("puente_no_configurado"); return respuesta(503, { ok: false, estado: "puente_no_configurado" }); }
  const a = await cargarLlamante(authorization, deps);
  if (!a.caller) return respuesta(a.status, { ok: false, estado: a.estado });
  const tenantId = a.caller.appId;
  if (!def.roles.includes(a.caller.role) || !TENANT_RE.test(String(tenantId || ""))) return respuesta(403, { ok: false, estado: "sin_permiso" });   if (a.caller.email !== cfg.emailPermitido) return respuesta(403, { ok: false, estado: "sin_permiso" });
  const h = await comprobarHealth(cfg, deps);
  if (h.bloqueado) { log("puente_bloqueado", h.motivo); deps.alerta?.({ fuente: "hycite", tipo: "puente_no_portal_real" }); return respuesta(503, { ok: false, estado: "puente_bloqueado" }); }
  if (!h.ok) { log("puente_no_disponible", h.fallo || h.motivo); return respuesta(ESTADO_HTTP[h.fallo] || 502, { ok: false, estado: "puente_no_disponible" }); }
  if (recurso === "health") { log("ok"); return respuesta(200, { ok: true, estado: "ok", fuente: "portal_real", mock: false, portalReal: true }); }
  const fecha = fechaChicago(deps.now());
  const ruta = "/" + VERSION_CONTRATO + "/tenants/" + encodeURIComponent(tenantId) + "/" + def.ruta + "?fecha=" + fecha;
  const r = await pedirPuente(cfg, ruta, deps.fetch);
  if (!r.ok) { log("puente_no_disponible", r.fallo); return respuesta(ESTADO_HTTP[r.fallo] || 502, { ok: false, estado: "puente_no_disponible" }); }
  const ctx = { tenantId, fecha };
  const v = recurso === "cumpleanos" ? validarCumpleanos(r.json, ctx) : validarPagos(r.json, ctx);
  if (v.bloqueado) { log("puente_bloqueado", v.motivo); deps.alerta?.({ fuente: "hycite", tipo: "puente_no_portal_real" }); return respuesta(503, { ok: false, estado: "puente_bloqueado" }); }
  if (!v.ok) { log("puente_no_disponible", v.motivo); if (v.motivo === "otro_tenant") deps.alerta?.({ fuente: "hycite", tipo: "otro_tenant" }); return respuesta(502, { ok: false, estado: "puente_no_disponible" }); }
  log("ok");
  return respuesta(200, { ok: true, estado: "ok", fuente: "portal_real", fecha, zonaHoraria: ZONA, ...v.datos });
}
export function fechaChicago(date) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const g = (k) => p.find((x) => x.type === k).value;
  return `${g("year")}-${g("month")}-${g("day")}`;
}
const esBisiesto = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
