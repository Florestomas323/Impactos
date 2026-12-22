// ═══ EJECUTOR DE LA MIGRACIÓN ══════════════════════════════════════════════
// Recibe el plan ya calculado (src/services/migration.ts) y lo escribe.
// `db` se inyecta: el mismo código corre en producción, en el emulador y en las
// pruebas en memoria.
//
// AVANCE POR LOTES. Antes el avance vivía en UN documento con una clave por
// registro: 31,361 claves ≈ 62,722 entradas de índice, y Firestore admite 40,000
// por documento. Ahora cada lote deja su propia marca pequeña en
// workspaces/{app}/_migration/v1/lotes/{subcol}_{n}, guardada en el MISMO batch
// que sus registros: o entran los registros y la marca, o no entra nada.
import { createHash } from "node:crypto";

export const LOTE = 300;                       // + 1 marca: lejos del tope de 500 por batch
export const TOPE_BYTES_LOTE = 4_000_000;      // Firestore admite 10 MiB por solicitud
export const TOPE_DOC = 1_048_576;
export const TOPE_INDICES = 40_000;
const REINTENTOS = 5;

// ── Medidas (reglas de tamaño de Firestore) ─────────────────────────────────
const utf8 = (s) => Buffer.byteLength(String(s), "utf8");
export function bytesValor(v) {
  if (v === null || v === undefined || typeof v === "boolean") return 1;
  if (typeof v === "number") return 8;
  if (typeof v === "string") return utf8(v) + 1;
  if (Array.isArray(v)) return v.reduce((a, x) => a + bytesValor(x), 0);
  if (v instanceof Date || typeof v?.toDate === "function") return 8;
  if (typeof v === "object") return Object.entries(v).reduce((a, [k, x]) => a + utf8(k) + 1 + bytesValor(x), 32);
  return 16;
}
export const bytesDocumento = (ruta, datos) => ruta.split("/").reduce((a, p) => a + utf8(p) + 1, 16) + bytesValor(datos) + 32;
// Cada campo simple genera 2 entradas (ascendente y descendente), también dentro de
// mapas; de una lista cuenta cada elemento. Aproximación por arriba.
export function entradasIndice(v) {
  if (Array.isArray(v)) return 2 + v.length;
  if (v && typeof v === "object" && !(v instanceof Date) && typeof v.toDate !== "function") return Object.values(v).reduce((a, x) => a + entradasIndice(x), 0);
  return 2;
}
const idValido = (id) => typeof id === "string" && id !== "" && id !== "." && id !== ".." && !id.includes("/") && !/^__.*__$/.test(id) && utf8(id) <= 1500;

// Comparación exacta sin importar el orden de las claves. migratedAt cambia en cada
// corrida (y `actualizado` toma ese valor si el registro no traía fecha).
const canon = (v) => Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? (typeof v.toDate === "function" ? v.toDate().toISOString() : v instanceof Date ? v.toISOString()
    : Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, canon(v[k])])))
  : v;
const contenido = (d) => { const { migratedAt, actualizado, ...r } = d; return JSON.stringify(canon({ ...r, actualizado: actualizado === migratedAt ? null : actualizado })); };

// ── Revisión previa: nada se escribe si algo no va a caber ──────────────────
export function revisarPlan(plan, app) {
  const problemas = [];
  const ver = (sub, id, datos) => {
    if (!idValido(id)) { problemas.push(`${sub}: el id "${String(id).slice(0, 60)}" no es válido en Firestore`); return; }
    const b = bytesDocumento(`workspaces/${app}/${sub}/${id}`, datos), n = entradasIndice(datos);
    if (b > TOPE_DOC) problemas.push(`${sub}/${id}: pesa ${b} bytes (máximo ${TOPE_DOC})`);
    if (n > TOPE_INDICES) problemas.push(`${sub}/${id}: ${n} entradas de índice (máximo ${TOPE_INDICES})`);
  };
  plan.records.forEach((r) => ver("records", r.id, r));
  plan.appts.forEach((a) => ver("appts", a.id, a));
  Object.entries(plan.shared).forEach(([k, v]) => ver("shared", k, { payload: v }));
  return problemas;
}

export function hacerLotes(items, max = LOTE) {
  const out = []; let act = [], peso = 0;
  for (const it of items) {
    const b = bytesValor(it.datos) + 300;
    if (act.length && (act.length >= max || peso + b > TOPE_BYTES_LOTE)) { out.push(act); act = []; peso = 0; }
    act.push(it); peso += b;
  }
  if (act.length) out.push(act);
  return out;
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function conReintento(fn, ms) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i + 1 >= REINTENTOS) throw e; await espera(ms * 2 ** i); }
  }
}
const sinCampos = { fieldMask: [] };           // solo interesa si existe

export async function ejecutarMigracion({ db, app, plan, log = () => {}, esperaMs = 500, lote = LOTE }) {
  const problemas = revisarPlan(plan, app);
  if (problemas.length) return { ok: false, etapa: "revision", problemas, errores: [], creados: {}, yaEstaban: {} };

  const ws = db.collection("workspaces").doc(app);
  const avance = ws.collection("_migration").doc("v1");
  await conReintento(() => ws.set({ nombre: app }, { merge: true }), esperaMs);
  await conReintento(() => avance.set({ estado: "en_curso", formato: "lotes", iniciado: new Date().toISOString() }, { merge: true }), esperaMs);

  const res = { ok: false, etapa: "escritura", problemas: [], errores: [], creados: {}, yaEstaban: {}, lotesSaltados: 0, lotes: 0 };
  const escribir = async (sub, items) => {
    res.creados[sub] = 0; res.yaEstaban[sub] = 0;
    const lotes = hacerLotes(items, lote);
    res.lotes += lotes.length;
    // Marcas de una corrida anterior.
    const nombre = (i) => `${sub}_${String(i + 1).padStart(5, "0")}`;
    const marcas = new Map();
    for (let i = 0; i < lotes.length; i += LOTE) {
      const refs = lotes.slice(i, i + LOTE).map((_, k) => avance.collection("lotes").doc(nombre(i + k)));
      (await conReintento(() => db.getAll(...refs), esperaMs)).forEach((s) => { if (s.exists) marcas.set(s.id, s.data()); });
    }
    for (let i = 0; i < lotes.length; i++) {
      const tramo = lotes[i], id = nombre(i);
      const huella = createHash("sha256").update(tramo.map((x) => x.id).join("\n")).digest("hex").slice(0, 32);
      if (marcas.get(id)?.huella === huella) { res.yaEstaban[sub] += tramo.length; res.lotesSaltados++; continue; }
      const refs = tramo.map((x) => ws.collection(sub).doc(x.id));
      try {
        const r = await conReintento(async () => {
          // Se relee en cada intento: si el envío anterior sí entró, no se repite.
          const existe = await db.getAll(...refs, sinCampos);
          const b = db.batch(); let n = 0;
          existe.forEach((s, k) => { if (!s.exists) { b.create(refs[k], tramo[k].datos); n++; } });   // create: nunca sobrescribe
          b.set(avance.collection("lotes").doc(id), { subcol: sub, n: tramo.length, creados: n, huella, primero: tramo[0].id, ultimo: tramo[tramo.length - 1].id, fecha: new Date().toISOString() });
          await b.commit();
          return n;
        }, esperaMs);
        res.creados[sub] += r; res.yaEstaban[sub] += tramo.length - r;
      } catch (e) {
        res.errores.push({ lote: id, registros: tramo.length, error: String(e?.message || e) });
        log(`  ⚠️ No entró el lote ${id} (${tramo.length}): ${e?.message}`);
      }
      if ((i + 1) % 10 === 0 || i + 1 === lotes.length) log(`  ${sub}: lote ${i + 1}/${lotes.length}`);
    }
  };
  const listas = {
    records: plan.records.map((r) => ({ id: r.id, datos: r })),
    appts: plan.appts.map((a) => ({ id: a.id, datos: a })),
    shared: Object.entries(plan.shared).map(([k, v]) => ({ id: k, datos: { payload: v } })),
  };
  for (const [sub, items] of Object.entries(listas)) await escribir(sub, items);
  if (res.errores.length) {
    await avance.set({ estado: "incompleta", errores: res.errores.slice(0, 50), actualizado: new Date().toISOString() }, { merge: true }).catch(() => {});
    return res;                                  // volver a correrlo continúa donde quedó
  }

  // ── Comprobación final: se relee TODO y se compara con el plan ─────────────
  res.etapa = "comprobacion";
  res.comprobados = 0; res.faltan = []; res.distintos = [];
  for (const [sub, items] of Object.entries(listas)) {
    for (const tramo of hacerLotes(items, lote)) {
      const snaps = await conReintento(() => db.getAll(...tramo.map((x) => ws.collection(sub).doc(x.id))), esperaMs);
      snaps.forEach((s, k) => {
        if (!s.exists) res.faltan.push(`${sub}/${tramo[k].id}`);
        else if (contenido(s.data()) !== contenido(tramo[k].datos)) res.distintos.push(`${sub}/${tramo[k].id}`);
        else res.comprobados++;
      });
    }
  }
  res.ok = !res.faltan.length && !res.distintos.length;
  await avance.set({ estado: res.ok ? "terminada" : "revisar", errores: [], comprobados: res.comprobados, faltan: res.faltan.length, distintos: res.distintos.length, terminado: new Date().toISOString() }, { merge: true });
  return res;
}

// ── Equipo: cuentas del sistema viejo → rol nuevo ───────────────────────────
export function planEquipo(estado, mapRol, superEmail) {
  const c = estado?.cuentasCustom;
  const lista = Array.isArray(c) ? c : c && typeof c === "object" ? Object.values(c) : [];
  const vistos = new Set(), equipo = [];
  lista.forEach((u) => {
    const email = String(u?.email || "").trim().toLowerCase();
    if (!email || vistos.has(email)) return;
    vistos.add(email);
    equipo.push({ email, nombre: u?.nombre || email, rolActual: u?.rol || "", rolNuevo: mapRol(u?.rol, email, superEmail) });
  });
  const n = (f) => equipo.filter((u) => f(u.rolNuevo)).length;
  const cupos = { distribuidor: n((r) => r === "distribuidor"), supervisor: n((r) => r === "supervisor"), telemarketing: n((r) => r.startsWith("telemarketing_")) };
  const excede = [cupos.distribuidor > 2 && "distribuidor (máx. 2)", cupos.supervisor > 2 && "supervisor (máx. 2)", cupos.telemarketing > 6 && "telemarketing (máx. 6)"].filter(Boolean);
  return { equipo, cupos, excede };
}
export async function crearInvitaciones({ db, app, equipo }) {
  let creadas = 0;
  for (const u of equipo) {
    if (u.rolNuevo === "super_admin") continue;   // entra con su perfil, no con invitación
    const ref = db.collection("invitations").doc(u.email);
    if ((await ref.get()).exists) continue;
    await ref.create({ email: u.email, emailNormalized: u.email, nombre: u.nombre, role: u.rolNuevo, appId: app, status: "invited", createdBy: "migracion", createdAt: new Date().toISOString(), legacyRole: u.rolActual });
    creadas++;
  }
  return creadas;
}
