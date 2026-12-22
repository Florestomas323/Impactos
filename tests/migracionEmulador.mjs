// ENSAYO COMPLETO contra el EMULADOR oficial: corre scripts/migrate.mjs tal cual,
// lo mata a la mitad y lo repite. Datos inventados. Se niega a correr sin emulador.
//   npx firebase emulators:exec -c <config> --project demo-impactos "node tests/migracionEmulador.mjs"
import assert from "node:assert/strict";
import { spawn, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import admin from "firebase-admin";
import { estadoInventado } from "./datosInventados.mjs";

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error("⛔ Solo corre con el emulador."); process.exit(1); }
const P = process.env.GCLOUD_PROJECT; assert.ok(P.startsWith("demo-"), "proyecto de demostración");
execSync("npx esbuild src/services/fragmentos.ts --bundle --platform=node --format=esm --outfile=dist-migration/fragmentos.js", { stdio: "inherit" });
const { partirEstado } = await import("../dist-migration/fragmentos.js");
admin.initializeApp({ projectId: P });
const db = admin.firestore();
const ws = db.collection("workspaces").doc("impactos");
const contar = async (c) => (await c.count().get()).data().count;
const seg = (t) => ((Date.now() - t) / 1000).toFixed(1) + " s";
const migrar = (args, alSalir) => new Promise((ok) => {
  const h = spawn("node", ["scripts/migrate.mjs", "--app", "impactos", ...args], { stdio: ["ignore", "pipe", "inherit"] });
  let out = ""; h.stdout.on("data", (d) => { out += d; alSalir?.(out, h); }); h.on("close", (code, senal) => ok({ code, senal, out }));
});
const huellaVieja = async () => { const h = createHash("sha256"); (await db.collection("crm_telemarketing").get()).docs.sort((a, b) => (a.id < b.id ? -1 : 1)).forEach((d) => h.update(d.id + JSON.stringify(d.data()) + d.updateTime.toMillis())); return h.digest("hex"); };

// 0) El avance viejo, contra el emulador (informativo: el emulador no siempre aplica el límite de índices)
const { docs } = partirEstado(estadoInventado());
for (const [id, payload] of Object.entries(docs)) await db.collection("crm_telemarketing").doc(id).set({ payload });
await admin.auth().createUser({ email: "jefe@prueba.test", displayName: "Jefe" });
const antes = await huellaVieja();
console.log(`Base vieja inventada: ${Object.keys(docs).length} documentos`);

// 1) Simulación: cero escrituras
let r = await migrar(["--dry", "--super", "jefe@prueba.test"]);
assert.equal(r.code, 0, r.out); assert.match(r.out, /RESULTADO: OK/); assert.match(r.out, /límites de Firestore: OK/); assert.ok(!r.out.includes("socia@prueba.test"), "correos ocultos");
assert.equal(await contar(ws.collection("records")), 0); console.log("1. Simulación: OK, cero escrituras");

// 2) Candados
for (const a of [["--run"], ["--run", "--confirmo", "otro", "--super", "jefe@prueba.test"], ["--run", "--confirmo", P]]) assert.equal((await migrar(a)).code, 1);
assert.equal(await contar(ws.collection("records")), 0); console.log("2. Candados: sin confirmar proyecto o sin Súper Admin no escribe");

// 3) Corte brusco a la mitad
const RUN = ["--run", "--confirmo", P, "--super", "jefe@prueba.test"];
let t = Date.now();
r = await migrar(RUN, (o, h) => { if (o.includes("records: lote 50/")) h.kill("SIGKILL"); });
assert.equal(r.senal, "SIGKILL"); const mitad = await contar(ws.collection("records"));
assert.ok(mitad >= 15000 && mitad < 31361, "mitad " + mitad); console.log(`3. Proceso matado a la mitad: ${mitad} registros (${seg(t)})`);

// 4) Repetir: continúa y termina
t = Date.now(); r = await migrar(RUN); assert.equal(r.code, 0, r.out.slice(-3000)); assert.match(r.out, /MIGRACIÓN COMPLETA Y COMPROBADA/);
assert.equal(await contar(ws.collection("records")), 31361); assert.equal(await contar(ws.collection("appts")), 900);
console.log(`4. Reanudada y comprobada: 31361 registros, 900 citas (${seg(t)})`);
console.log(r.out.slice(r.out.indexOf("ESCRITURA")).split("\n").slice(0, 6).join("\n"));

// 5) Otra vez: no cambia nada
r = await migrar(RUN); assert.equal(r.code, 0); assert.match(r.out, /creados: records 0 · appts 0 · shared 0/); assert.equal(await contar(ws.collection("records")), 31361); console.log("5. Tercera corrida: cero duplicados");

// 6) Accesos y sistema viejo intacto
const u = await admin.auth().getUserByEmail("jefe@prueba.test");
assert.equal((await db.collection("users").doc(u.uid).get()).data().role, "super_admin"); assert.equal(await contar(db.collection("invitations")), 4);
assert.equal(await huellaVieja(), antes, "crm_telemarketing cambió"); console.log("6. Súper Admin y 4 invitaciones creados; crm_telemarketing intacto");
console.log("ENSAYO COMPLETO: OK"); process.exit(0);
