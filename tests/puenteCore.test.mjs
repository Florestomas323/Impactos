// Puente Hy-Cite (Fase 1, PORTAL REAL SOLO TOMAS): proxy /api/hycite/* sin red real.
// Correr: node --test tests/puenteCore.test.mjs
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  atender, leerConfig, fechaChicago, diaMesValidoPara, urlPermitida, _resetHealthCache,
} from "../api/_lib/puenteCore.js";

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/hycite/${n}.json`, import.meta.url), "utf8"));
const TOKEN = "token-de-prueba-NO-REAL";
const URL_PUENTE = "https://puente.example.invalid";
const ENV = { IMPACTOS_PUENTE_HABILITADO: "true", IMPACTOS_PUENTE_URL: URL_PUENTE, IMPACTOS_PUENTE_TOKEN: TOKEN, IMPACTOS_PUENTE_TIMEOUT_MS: "100", IMPACTOS_HYCITE_EMAIL_PERMITIDO: "tomas@ejemplo.invalid" };
// 2026-12-14 09:00 en Chicago (CST = UTC-6)
const AHORA = new Date("2026-12-14T15:00:00Z");

const USUARIOS = {
  tomas: { role: "super_admin", status: "active", appId: "impactos", email: "tomas@ejemplo.invalid" },
  angie: { role: "distribuidor", status: "active", appId: "impactos" },
  yeli: { role: "telemarketing_ventas", status: "active", appId: "impactos" },
  baja: { role: "distribuidor", status: "inactive", appId: "impactos" },
};

const json = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

// Puente falso: rutas -> respuesta. Registra llamadas.
function puenteFalso(rutas) {
  const llamadas = [];
  const f = async (url, opts) => {
    llamadas.push({ url, opts });
    const path = url.slice(URL_PUENTE.length);
    const h = rutas[path.split("?")[0]] ?? rutas["*"];
    if (!h) return json(404, { ok: false });
    return typeof h === "function" ? h(url, opts, llamadas) : h.clone();
  };
  f.llamadas = llamadas;
  return f;
}
const salud = () => json(200, fx("health-mock"));

function deps(fetchImpl, extra = {}) {
  const logs = [], alertas = [];
  return {
    fetch: fetchImpl,
    now: () => extra.ahora || AHORA,
    verifyIdToken: async (t) => { if (!t.startsWith("idtoken-")) throw new Error("bad"); return { uid: t.slice(8) }; },
    leerUsuario: async (uid) => USUARIOS[uid] || null,
    log: (e) => logs.push(e),
    alerta: (e) => alertas.push(e),
    logs, alertas,
  };
}
const pedir = (recurso, d, { env = ENV, uid = "tomas", method = "GET" } = {}) =>
  atender(recurso, { method, authorization: uid ? `Bearer idtoken-${uid}` : undefined, env, deps: d });

const RUTA_C = "/v1/tenants/impactos/cumpleanos";
const RUTA_P = "/v1/tenants/impactos/pagos-diarios";

beforeEach(() => _resetHealthCache());

// ── Flag ────────────────────────────────────────────────────────────────────
test("flag apagado (por defecto): 503 integracion_no_activada y CERO llamadas", async () => {
  const f = puenteFalso({ "/health": salud() });
  for (const env of [{}, { ...ENV, IMPACTOS_PUENTE_HABILITADO: "false" }, { ...ENV, IMPACTOS_PUENTE_HABILITADO: "1" }, { ...ENV, IMPACTOS_PUENTE_HABILITADO: "TRUE" }]) {
    const d = deps(f);
    const r = await pedir("cumpleanos", d, { env, uid: null });
    assert.equal(r.status, 503);
    assert.equal(r.body.estado, "integracion_no_activada");
  }
  assert.equal(f.llamadas.length, 0);
});

test("configuración: sin token o con URL insegura => puente_no_configurado, sin llamadas", async () => {
  const f = puenteFalso({ "/health": salud() });
  for (const extra of [{ IMPACTOS_PUENTE_TOKEN: "" }, { IMPACTOS_PUENTE_URL: "http://puente.example.invalid" }, { IMPACTOS_PUENTE_URL: "https://u:p@x.invalid" }, { IMPACTOS_PUENTE_URL: "" }]) {
    const r = await pedir("cumpleanos", deps(f), { env: { ...ENV, ...extra } });
    assert.equal(r.body.estado, "puente_no_configurado");
  }
  assert.equal(f.llamadas.length, 0);
  assert.equal(urlPermitida("http://localhost:8787"), true);
  assert.equal(leerConfig({ IMPACTOS_PUENTE_TIMEOUT_MS: "999999" }).timeoutMs, 8000);
  assert.equal(leerConfig({}).timeoutMs, 4000);
});

// ── Autenticación / roles / tenant ─────────────────────────────────────────
test("sin sesión o token inválido => 401; inactivo o rol no permitido => 403; sin tocar el puente", async () => {
  const f = puenteFalso({ "/health": salud() });
  assert.equal((await pedir("cumpleanos", deps(f), { uid: null })).status, 401);
  assert.equal((await atender("cumpleanos", { method: "GET", authorization: "Bearer basura", env: ENV, deps: deps(f) })).status, 401);
  assert.equal((await pedir("cumpleanos", deps(f), { uid: "baja" })).status, 403);
  assert.equal((await pedir("cumpleanos", deps(f), { uid: "yeli" })).status, 403);
  assert.equal((await pedir("cumpleanos", deps(f), { uid: "fantasma" })).status, 403);
  assert.equal(f.llamadas.length, 0);
});

test("solo GET y solo recursos de la lista", async () => {
  const f = puenteFalso({ "/health": salud() });
  assert.equal((await pedir("cumpleanos", deps(f), { method: "POST" })).status, 405);
  assert.equal((await pedir("../admin", deps(f))).status, 404);
  assert.equal(f.llamadas.length, 0);
});

// ── Feliz / vacío ───────────────────────────────────────────────────────────
test("feliz cumpleaños: tenant del perfil, fecha Chicago, Bearer de servicio, solo campos permitidos", async () => {
  const body = fx("cumpleanos-feliz");
  body.items[0].telefono = "555-000-0000"; // campo extra: no debe salir
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: json(200, body) });
  const r = await pedir("cumpleanos", deps(f));
  assert.equal(r.status, 200);
  assert.equal(r.body.estado, "ok");
  assert.equal(r.body.fuente, "portal_real");
  assert.equal(r.body.fecha, "2026-12-14");
  assert.equal(r.body.items.length, 2);
  assert.deepEqual(Object.keys(r.body.items[0]).sort(), ["clienteId", "diaMes", "nombre"]);
  const llamada = f.llamadas.find((l) => l.url.includes("/cumpleanos"));
  assert.equal(llamada.url, `${URL_PUENTE}${RUTA_C}?fecha=2026-12-14`);
  assert.equal(llamada.opts.method, "GET");
  assert.equal(llamada.opts.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(llamada.opts.redirect, "error");
});

test("feliz pagos diarios: total recibido solo suma 'recibido'", async () => {
  const f = puenteFalso({ "/health": salud(), [RUTA_P]: json(200, fx("pagos-diarios-feliz")) });
  const r = await pedir("pagos-diarios", deps(f), { uid: "tomas" });
  assert.equal(r.status, 200);
  assert.equal(r.body.items.length, 3);
  assert.equal(r.body.totalRecibidoCentavos, 12500);
});

test("vacío: items [] es éxito con lista vacía (no error, no relleno)", async () => {
  const c = { ...fx("cumpleanos-feliz"), items: [] };
  const p = { ...fx("pagos-diarios-feliz"), items: [] };
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: json(200, c), [RUTA_P]: json(200, p) });
  const rc = await pedir("cumpleanos", deps(f));
  const rp = await pedir("pagos-diarios", deps(f));
  assert.deepEqual([rc.status, rc.body.items], [200, []]);
  assert.deepEqual([rp.status, rp.body.items, rp.body.totalRecibidoCentavos], [200, [], 0]);
});

test("health del proxy: ok solo con mock=true y portalReal=false", async () => {
  const f = puenteFalso({ "/health": salud() });
  const r = await pedir("health", deps(f));
  assert.deepEqual(r.body, { ok: true, estado: "ok", fuente: "portal_real", mock: false, portalReal: true });
});

// ── Guard mock/portalReal ───────────────────────────────────────────────────
test("portalReal=true o mock=false en /health => puente_bloqueado + alerta, sin pedir datos", async () => {
  for (const h of [{ ...fx("health-mock"), portalReal: false }, { ...fx("health-mock"), mock: true }, { ok: true }]) {
    _resetHealthCache();
    const f = puenteFalso({ "/health": json(200, h), [RUTA_C]: json(200, fx("cumpleanos-feliz")) });
    const d = deps(f);
    const r = await pedir("cumpleanos", d);
    assert.equal(r.status, 503);
    assert.equal(r.body.estado, "puente_bloqueado");
    assert.equal(d.alertas.length, 1);
    assert.equal(f.llamadas.filter((l) => l.url.includes("cumpleanos")).length, 0);
  }
});

test("portalReal=true en la RESPUESTA de datos (aunque /health diga mock) => bloqueado, sin datos", async () => {
  const f = puenteFalso({ "/health": salud(), [RUTA_P]: json(200, { ...fx("pagos-diarios-feliz"), portalReal: true }) });
  const d = deps(f);
  const r = await pedir("pagos-diarios", d);
  assert.equal(r.body.estado, "puente_bloqueado");
  assert.equal(r.body.items, undefined);
  assert.equal(d.alertas.length, 1);
});

// ── Errores del puente: fallo cerrado ───────────────────────────────────────
for (const st of [401, 403, 404, 429]) {
  test(`puente responde ${st} => puente_no_disponible, SIN reintento`, async () => {
    const f = puenteFalso({ "/health": salud(), [RUTA_C]: json(st, { ok: false }) });
    const r = await pedir("cumpleanos", deps(f));
    assert.equal(r.status, 502);
    assert.equal(r.body.estado, "puente_no_disponible");
    assert.equal(r.body.items, undefined);
    assert.equal(f.llamadas.filter((l) => l.url.includes("cumpleanos")).length, 1);
  });
}

test("5xx: un solo reintento; si se recupera, datos ok", async () => {
  let n = 0;
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: () => (++n === 1 ? json(503, "caído") : json(200, fx("cumpleanos-feliz"))) });
  const r = await pedir("cumpleanos", deps(f));
  assert.equal(r.status, 200);
  assert.equal(n, 2);
});

test("5xx dos veces => puente_no_disponible (máximo 2 intentos)", async () => {
  let n = 0;
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: () => { n++; return json(500, "x"); } });
  const r = await pedir("cumpleanos", deps(f));
  assert.equal(r.body.estado, "puente_no_disponible");
  assert.equal(n, 2);
});

test("error de red: un reintento y luego fallo cerrado", async () => {
  let n = 0;
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: () => { n++; throw new TypeError("fetch failed"); } });
  const r = await pedir("cumpleanos", deps(f));
  assert.equal(r.body.estado, "puente_no_disponible");
  assert.equal(n, 2);
});

test("timeout: 504 puente_no_disponible, sin reintento", async () => {
  let n = 0;
  const lento = (url, opts) => { n++; return new Promise((_, rej) => opts.signal.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" })))); };
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: lento });
  const r = await pedir("cumpleanos", deps(f));
  assert.equal(r.status, 504);
  assert.equal(r.body.estado, "puente_no_disponible");
  assert.equal(n, 1);
});

test("timeout en /health => no se piden datos", async () => {
  const lento = (url, opts) => new Promise((_, rej) => opts.signal.addEventListener("abort", () => rej(new Error("abort"))));
  const f = puenteFalso({ "/health": lento, [RUTA_C]: json(200, fx("cumpleanos-feliz")) });
  const r = await pedir("cumpleanos", deps(f));
  assert.equal(r.status, 504);
  assert.equal(f.llamadas.filter((l) => l.url.includes("cumpleanos")).length, 0);
});

test("JSON inválido o esquema roto => puente_no_disponible, sin datos", async () => {
  const malos = [
    json(200, "<html>no es json</html>"),
    json(200, "[]"),
    json(200, { ...fx("cumpleanos-feliz"), items: "no-array" }),
    json(200, { ...fx("cumpleanos-feliz"), zonaHoraria: "UTC" }),
    json(200, { ...fx("cumpleanos-feliz"), fecha: "2026-12-15" }),
    json(200, { ...fx("cumpleanos-feliz"), items: [{ clienteId: "x y", nombre: "A", diaMes: "12-14" }] }),
    json(200, { ...fx("cumpleanos-feliz"), items: [{ clienteId: "C1", nombre: "A", diaMes: "11-15" }] }),
    json(200, { ...fx("cumpleanos-feliz"), ok: false }),
  ];
  for (const m of malos) {
    const f = puenteFalso({ "/health": salud(), [RUTA_C]: m });
    const r = await pedir("cumpleanos", deps(f));
    assert.equal(r.body.estado, "puente_no_disponible");
    assert.equal(r.body.items, undefined);
  }
  const p = fx("pagos-diarios-feliz");
  for (const it of [{ montoCentavos: 75.5 }, { montoCentavos: -1 }, { moneda: "MXN" }, { estado: "reembolsado" }, { fecha: "2026-12-13" }]) {
    const f = puenteFalso({ "/health": salud(), [RUTA_P]: json(200, { ...p, items: [{ ...p.items[0], ...it }] }) });
    assert.equal((await pedir("pagos-diarios", deps(f))).body.estado, "puente_no_disponible", JSON.stringify(it));
  }
});

test("otro tenant (sobre o item) => puente_no_disponible + alerta; nunca se muestran", async () => {
  const c = fx("cumpleanos-feliz");
  for (const body of [{ ...c, tenantId: "otra" }, { ...c, items: [{ ...c.items[0], tenantId: "otra" }] }]) {
    const f = puenteFalso({ "/health": salud(), [RUTA_C]: json(200, body) });
    const d = deps(f);
    const r = await pedir("cumpleanos", d);
    assert.equal(r.body.estado, "puente_no_disponible");
    assert.equal(r.body.items, undefined);
    assert.deepEqual(d.alertas.map((a) => a.tipo), ["otro_tenant"]);
  }
});

// ── Fecha America/Chicago ───────────────────────────────────────────────────
test("fechaChicago: borde de medianoche UTC y cambio de horario", () => {
  assert.equal(fechaChicago(new Date("2026-12-15T03:30:00Z")), "2026-12-14"); // 21:30 CST del 14
  assert.equal(fechaChicago(new Date("2026-12-15T06:00:00Z")), "2026-12-15"); // 00:00 CST del 15
  assert.equal(fechaChicago(new Date("2026-07-04T04:59:00Z")), "2026-07-03"); // 23:59 CDT
  assert.equal(fechaChicago(new Date("2026-07-04T05:00:00Z")), "2026-07-04");
  assert.equal(fechaChicago(new Date("2026-03-08T08:30:00Z")), "2026-03-08"); // día del cambio a CDT
});

test("a las 21:30 de Chicago se piden los datos de HOY en Chicago (no de mañana UTC)", async () => {
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: json(200, fx("cumpleanos-feliz")) });
  const r = await pedir("cumpleanos", deps(f, { ahora: new Date("2026-12-15T03:30:00Z") }));
  assert.equal(r.status, 200);
  assert.ok(f.llamadas.some((l) => l.url.endsWith("?fecha=2026-12-14")));
});

test("29-feb se acepta el 28-feb solo en años NO bisiestos (propuesta)", () => {
  assert.equal(diaMesValidoPara("02-29", "2027-02-28"), true);
  assert.equal(diaMesValidoPara("02-29", "2028-02-28"), false);
  assert.equal(diaMesValidoPara("02-29", "2028-02-29"), true);
});

// ── Logs sin secretos ni PII ────────────────────────────────────────────────
test("los logs no contienen token, URL del puente ni nombres de clientes", async () => {
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: json(200, fx("cumpleanos-feliz")), [RUTA_P]: json(500, "x") });
  const d = deps(f);
  await pedir("cumpleanos", d);
  await pedir("pagos-diarios", d);
  const todo = JSON.stringify([d.logs, d.alertas]);
  assert.ok(d.logs.length >= 2);
  for (const prohibido of [TOKEN, "puente.example.invalid", "Ficticio", "idtoken-"]) assert.ok(!todo.includes(prohibido), prohibido);
});

test("caché de /health: dos peticiones seguidas = un solo /health", async () => {
  const f = puenteFalso({ "/health": salud(), [RUTA_C]: json(200, fx("cumpleanos-feliz")) });
  await pedir("cumpleanos", deps(f));
  await pedir("cumpleanos", deps(f));
  assert.equal(f.llamadas.filter((l) => l.url.endsWith("/health")).length, 1);
});

// ── Respuestas con la forma EXACTA que hoy emite el puente (datos ficticios) ──
const sobrePuente = (items) => ({ ok: true, mock: false, portalReal: true, fuente: "portal_real", tenant: "impactos", tenantId: "impactos",
  fecha: "2026-12-14", zona: "America/Chicago", zonaHoraria: "America/Chicago", actualizadoEn: "2026-12-14T14:58:00.000Z", items, data: items });
test("forma real del puente: cumpleaños del mes y pagos de hoy llegan con conteos y hora de actualización", async () => {
  const f = puenteFalso({ "/health": salud,
    [RUTA_C]: () => json(200, sobrePuente([{ clienteId: "FIC-1", nombre: "Cliente Ficticio A", diaMes: "12-03" }, { clienteId: "a1b2c3d4e5f6a1b2c3d4e5f6", nombre: "Cliente Ficticio B", diaMes: "12-28" }])),
    [RUTA_P]: () => json(200, sobrePuente([{ pagoId: "0123456789abcdef01234567", clienteId: "L-1", nombre: "Ana Ficticia", montoCentavos: 2550, moneda: "USD", fecha: "2026-12-14", estado: "recibido" }])) });
  const c = await pedir("cumpleanos", deps(f));
  assert.equal(c.status, 200); assert.equal(c.body.items.length, 2); assert.equal(c.body.actualizadoEn, "2026-12-14T14:58:00.000Z");
  const p = await pedir("pagos-diarios", deps(f));
  assert.equal(p.status, 200); assert.equal(p.body.items.length, 1); assert.equal(p.body.totalRecibidoCentavos, 2550);
});
for (const [motivo, estado] of [["datos_en_preparacion", "datos_en_preparacion"], ["reporte_no_disponible", "reporte_no_disponible"], ["sesion_vencida", "sesion_portal_vencida"], ["sesion_no_vinculada", "sesion_portal_vencida"]]) {
  test(`puente 503 ${motivo} => ${estado}, sin reintento ni datos`, async () => {
    const f = puenteFalso({ "/health": salud, [RUTA_C]: () => json(503, { error: motivo }) });
    const r = await pedir("cumpleanos", deps(f));
    assert.equal(r.status, 503); assert.equal(r.body.estado, estado); assert.equal(r.body.items, undefined);
    assert.equal(f.llamadas.filter((l) => l.url.includes(RUTA_C)).length, 1);
  });
}
test("puente 503 con motivo desconocido => puente_no_disponible (con reintento)", async () => {
  const f = puenteFalso({ "/health": salud, [RUTA_C]: () => json(503, { error: "otra_cosa" }) });
  const r = await pedir("cumpleanos", deps(f));
  assert.equal(r.body.estado, "puente_no_disponible");
  assert.equal(f.llamadas.filter((l) => l.url.includes(RUTA_C)).length, 2);
});

// ── Lecturas nuevas (clientes, cobranza, ventas, compras, productos) ─────────
const sobre = (items) => ({ ok: true, mock: false, portalReal: true, fuente: "portal_real", tenantId: "impactos", fecha: "2026-12-14", zonaHoraria: "America/Chicago", actualizadoEn: "2026-12-14T14:59:00.000Z", items });
const CLIENTE = { clienteId: "F0001", nombre: "Cliente Ficticio", saldoCentavos: 12000, moneda: "USD", ultimoPedido: "2026-01-15", moroso: 500, nivel: "A", emprendedor: "Vendedor Ficticio", estado: "Actual" };

test("lecturas nuevas: clientes y cobranza pasan solo los campos del esquema", async () => {
  for (const recurso of ["clientes", "cobranza"]) {
    _resetHealthCache();
    const f = puenteFalso({ "/health": salud(), [`/v1/tenants/impactos/${recurso}`]: json(200, sobre([{ ...CLIENTE, telefono: "555", correo: "x@ejemplo.invalid" }])) });
    const r = await pedir(recurso, deps(f));
    assert.equal(r.status, 200, recurso);
    assert.equal(r.body.items.length, 1);
    assert.ok(!("telefono" in r.body.items[0]) && !("correo" in r.body.items[0]));
    assert.equal(r.body.actualizadoEn, "2026-12-14T14:59:00.000Z");
  }
});
test("lecturas nuevas: ventas, compras y productos válidos", async () => {
  const casos = {
    ventas: { ordenId: "O1", volumenCentavos: -1500, moneda: "USD", fechaOrden: "2026-12-01", fechaProceso: null, clienteId: "F0001", distribuidor: "D1", emprendedor: null, reclutador: null },
    compras: { compraId: "abc", distribuidor: "D1", nombre: "Distribuidor Ficticio", actualCentavos: 100, anteriorCentavos: null, moneda: "USD", variacion: "5%" },
    productos: { productoId: "p1", cliente: "Cliente Ficticio", articulos: "Olla ficticia", fecha: "2026-12-01" },
  };
  for (const [recurso, item] of Object.entries(casos)) {
    _resetHealthCache();
    const f = puenteFalso({ "/health": salud(), [`/v1/tenants/impactos/${recurso}`]: json(200, sobre([item])) });
    const r = await pedir(recurso, deps(f));
    assert.equal(r.status, 200, recurso); assert.equal(r.body.items.length, 1);
  }
});
test("lecturas nuevas: item raro, mock o 503 honesto => nunca datos inventados", async () => {
  let f = puenteFalso({ "/health": salud(), "/v1/tenants/impactos/ventas": json(200, sobre([{ ordenId: "O 1 <x>", volumenCentavos: 1 }])) });
  assert.equal((await pedir("ventas", deps(f))).body.estado, "puente_no_disponible");
  _resetHealthCache();
  f = puenteFalso({ "/health": salud(), "/v1/tenants/impactos/clientes": json(200, { ...sobre([CLIENTE]), mock: true }) });
  assert.equal((await pedir("clientes", deps(f))).body.estado, "puente_bloqueado");
  _resetHealthCache();
  f = puenteFalso({ "/health": salud(), "/v1/tenants/impactos/compras": json(503, { error: "reporte_no_disponible" }) });
  const r = await pedir("compras", deps(f));
  assert.equal(r.status, 503); assert.equal(r.body.estado, "reporte_no_disponible");
});
test("ruta dinámica: solo recursos de la lista", async () => {
  const { default: h } = await import("../api/hycite/[recurso].js");
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  h({ query: { recurso: "aplicar-pagos" }, method: "GET", headers: {} }, res);
  assert.equal(res.code, 404);
});
