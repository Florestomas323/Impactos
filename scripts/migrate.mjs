#!/usr/bin/env node
/**
 * MIGRADOR ImpactOS — crm_telemarketing → workspaces/{appId}
 *
 *   node scripts/migrate.mjs --app impactos --dry
 *   node scripts/migrate.mjs --app impactos --run --super correo@gmail.com --confirmo <id-del-proyecto>
 *
 * Reglas: SOLO copia. Nunca borra ni modifica crm_telemarketing, y nunca
 * sobrescribe un documento nuevo que ya exista. Correrlo dos veces no duplica.
 * Se puede interrumpir y reanudar: el avance va por lotes en _migration/v1/lotes
 * (ver scripts/lib/migrador.mjs). Al final relee todo y lo compara con el plan.
 *
 * Requiere: npm i firebase-admin
 *           GOOGLE_APPLICATION_CREDENTIALS=/ruta/serviceAccount.json
 */
import fs from "node:fs";
import admin from "firebase-admin";
import { joinLegacyDocs, planMigration, verifyMigration, formatReport, mapLegacyRole } from "../dist-migration/migration.js";
import { ejecutarMigracion, revisarPlan, planEquipo, crearInvitaciones } from "./lib/migrador.mjs";

const arg = (n, d = null) => { const i = process.argv.indexOf("--" + n); return i > -1 ? (process.argv[i + 1]?.startsWith("--") ? true : process.argv[i + 1]) : d; };
const APP = arg("app", "impactos");
const SUPER_EMAIL = (arg("super", "") || process.env.SUPER_EMAIL || "").toLowerCase();
const DRY = !process.argv.includes("--run");      // antes, "--run" al final del comando se leía como simulación
const LEGACY_COL = "crm_telemarketing";

if (!admin.apps.length) admin.initializeApp();
const dbReal = admin.firestore();

// CANDADO DE SIMULACIÓN: en --dry cualquier intento de escribir revienta el
// proceso en vez de escribir. No es solo que "no llamemos" a los métodos de
// escritura: aquí no existen.
const bloquear = (m) => () => { throw new Error(`SIMULACIÓN: se intentó escribir (${m}). Abortado, no se tocó Firestore.`); };
const soloLectura = (ref) => new Proxy(ref, {
  get(t, k) {
    if (["set", "create", "update", "delete", "add"].includes(k)) return bloquear(String(k));
    const v = t[k];
    if (typeof v === "function") return (...a) => { const r = v.apply(t, a); return (r && (r.doc || r.get)) ? soloLectura(r) : r; };
    return v;
  },
});
const db = DRY
  ? new Proxy(dbReal, {
      get(t, k) {
        if (k === "batch") return bloquear("batch");
        if (k === "collection") return (n) => soloLectura(t.collection(n));
        const v = t[k];
        return typeof v === "function" ? v.bind(t) : v;
      },
    })
  : dbReal;
const log = (...a) => console.log(...a);
const oculto = (e) => e.replace(/^(.{2}).*(@.*)$/, "$1***$2");   // el reporte puede quedar en GitHub

async function main() {
  log(`\n${DRY ? "SIMULACIÓN (no escribe nada)" : "MIGRACIÓN REAL"} — app: ${APP}\n`);

  // 1) Leer el sistema viejo (solo lectura) y rearmar el estado
  const snap = await db.collection(LEGACY_COL).get();
  const docs = {};
  snap.forEach((d) => { const p = d.data()?.payload; if (p !== undefined) docs[d.id] = p; });
  log(`Documentos leídos de ${LEGACY_COL}: ${snap.size}`);
  const avisosUnion = [];
  const estado = joinLegacyDocs(docs, avisosUnion);

  // 2) Plan + verificación ANTES de tocar nada
  const plan = planMigration(estado, APP, new Date(), avisosUnion);
  const reporte = verifyMigration(estado, plan, APP);
  log("\n" + formatReport(reporte) + "\n");
  if (!reporte.ok) { log("Los conteos no cuadran. No se escribe nada. Revisa el reporte."); process.exit(1); }

  const problemas = revisarPlan(plan, APP);
  const { equipo, cupos, excede } = planEquipo(estado, mapLegacyRole, SUPER_EMAIL);
  const textoEquipo = [
    "", `EQUIPO ACTUAL: ${equipo.length} cuentas`,
    ...equipo.map((u) => `  ${u.nombre} | ${oculto(u.email)} | hoy: ${u.rolActual || "sin rol"} | nuevo: ${u.rolNuevo}`),
    `Cupos: ${cupos.distribuidor} distribuidor · ${cupos.supervisor} supervisor · ${cupos.telemarketing} telemarketing`,
    ...(excede.length ? [`⚠️ Se pasan de cupo: ${excede.join(", ")}`] : []),
    "", problemas.length ? `NO CABEN EN FIRESTORE: ${problemas.length}\n  ` + problemas.slice(0, 50).join("\n  ") : "Tamaños y límites de Firestore: OK",
  ].join("\n");
  log(textoEquipo);

  if (DRY) {
    // Lista con correos completos: solo a un archivo que el workflow cifra (el repo es público).
    const destino = arg("equipo", "");
    if (typeof destino === "string" && destino) fs.writeFileSync(destino, JSON.stringify({ equipo, cupos, excede, documentos: snap.size }, null, 2));
    // Único efecto de la simulación: un archivo de texto LOCAL. Cero escrituras en Firestore.
    fs.writeFileSync(`reporte-migracion-${APP}.txt`, formatReport(reporte) + "\n" + textoEquipo);
    log(`\nSimulación lista — CERO escrituras en Firestore. Reporte: reporte-migracion-${APP}.txt`);
    if (problemas.length) process.exit(1);
    return;
  }

  // 3) Candados de la corrida real
  const credencial = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const proyecto = credencial ? JSON.parse(fs.readFileSync(credencial, "utf8")).project_id : (process.env.GCLOUD_PROJECT || "");
  if (!proyecto || arg("confirmo", "") !== proyecto) { log(`⛔ Falta confirmar el proyecto: --confirmo ${proyecto || "<id>"}`); process.exit(1); }
  if (!SUPER_EMAIL) { log("⛔ Falta --super: sin él, tu cuenta quedaría como distribuidor."); process.exit(1); }
  if (excede.length) { log("⛔ El equipo no cabe en los cupos. Ajusta la lista antes de migrar."); process.exit(1); }

  // 4) Escribir por lotes y comprobar
  const r = await ejecutarMigracion({ db, app: APP, plan, log });
  let inv = 0, sup = "pendiente";
  if (r.ok) {
    inv = await crearInvitaciones({ db, app: APP, equipo });
    // Súper Admin: su perfil se crea aquí, una vez, si ya entró antes con Google.
    try {
      const u = await admin.auth().getUserByEmail(SUPER_EMAIL);
      const ref = db.collection("users").doc(u.uid);
      if (!(await ref.get()).exists) await ref.create({ email: SUPER_EMAIL, emailNormalized: SUPER_EMAIL, nombre: u.displayName || SUPER_EMAIL, role: "super_admin", appId: APP, status: "active", createdAt: new Date().toISOString() });
      sup = (await ref.get()).data().role === "super_admin" ? "listo" : "REVISAR: ya tenía otro rol";
    } catch (e) { sup = `pendiente (${e?.code || e?.message})`; }
  }
  const total = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(" · ");
  const texto = formatReport(reporte) + "\n" + textoEquipo + `\n\nESCRITURA\n  creados: ${total(r.creados)}\n  ya estaban: ${total(r.yaEstaban)}\n  errores: ${r.errores.length}` +
    `\n  comprobados: ${r.comprobados ?? 0} · faltan: ${r.faltan?.length ?? "-"} · distintos: ${r.distintos?.length ?? "-"}\n  invitaciones: ${inv} · Súper Admin: ${sup}` +
    (r.ok ? "\n\nMIGRACIÓN COMPLETA Y COMPROBADA" : `\n\nMIGRACIÓN INCOMPLETA (${r.etapa}). Vuelve a correrla: continúa donde quedó.\n` + JSON.stringify({ errores: r.errores.slice(0, 20), faltan: r.faltan?.slice(0, 20), distintos: r.distintos?.slice(0, 20), problemas: r.problemas.slice(0, 20) }, null, 2));
  fs.writeFileSync(`reporte-migracion-${APP}.txt`, texto);
  log("\n" + texto + "\n\ncrm_telemarketing NO fue modificado.");
  if (!r.ok) process.exit(1);
}
main().then(() => process.exit(0)).catch((e) => { console.error("ERROR:", e); process.exit(1); });
