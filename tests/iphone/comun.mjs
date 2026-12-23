// App REAL en WebKit con perfil de iPhone, contra el emulador. Nunca sale a Firebase real.
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import { execSync } from "node:child_process";
import admin from "firebase-admin"; import { webkit, devices } from "playwright";
export const P = process.env.GCLOUD_PROJECT;
if (!process.env.FIRESTORE_EMULATOR_HOST || !P?.startsWith("demo-")) { console.error("⛔ Solo con emulador."); process.exit(1); }
admin.initializeApp({ projectId: P }); export const db = admin.firestore(); export const col = db.collection("crm_telemarketing");
export const CORREO = "florestomas323@gmail.com", CLAVE = "solo-emulador-1";
export const directas = { n: 0 };
export async function sembrar(docs) { for (const [id, payload] of Object.entries(docs)) await col.doc(id).set({ payload }); try { await admin.auth().createUser({ email: CORREO, password: CLAVE, emailVerified: true }); } catch {} }
export function servir(dir, puerto) {
  const tipos = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png" };
  return new Promise((ok) => { const s = http.createServer((q, r) => { let f = path.join(dir, decodeURI(q.url.split("?")[0])); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, "index.html"); r.setHeader("content-type", tipos[path.extname(f)] || "text/plain"); fs.createReadStream(f).pipe(r); }).listen(puerto, () => ok(s)); });
}
// Memoria de los procesos de la página (MB)
export const memoria = () => { let mb = 0; for (const l of execSync("ps -eo rss,args").toString().split("\n")) if (/WebProcess|WPEWebProcess|MiniBrowser.*web/i.test(l) && !/grep/.test(l)) mb += parseInt(l) / 1024; return Math.round(mb); };
export function pico() { let m = 0; const t = setInterval(() => { m = Math.max(m, memoria()); }, 150); return { leer: () => m, reiniciar: () => { m = 0; }, fin: () => { clearInterval(t); return m; } }; }
const EMU = `(()=>{const o=firebase.initializeApp.bind(firebase);firebase.initializeApp=(...a)=>{const app=o(...a);firebase.firestore().useEmulator('127.0.0.1',8080);firebase.auth().useEmulator('http://127.0.0.1:9099',{disableWarnings:true});return app;};})();`;
export async function abrir(puerto, opciones = {}) {
  // Navegador NUEVO en cada apertura, con los datos guardados de la anterior (como el teléfono).
  const { defaultBrowserType, ...perfil } = devices["iPhone 13"];
  const ctx = await webkit.launchPersistentContext(opciones.perfil, { ...perfil, serviceWorkers: "block" });
  const page = ctx.pages()[0] || await ctx.newPage(); const errores = []; page.on("pageerror", (e) => errores.push(String(e))); page.on("crash", () => errores.push("CRASH"));
  await page.route((u) => u.hostname.endsWith("googleapis.com"), (r) => r.abort());
  // La lectura directa va al emulador, con las mismas reglas.
  await page.route((u) => u.hostname === "firestore.googleapis.com" && u.pathname.includes(":runQuery"), async (r) => { const x = await fetch(r.request().url().replace("https://firestore.googleapis.com", "http://127.0.0.1:8080"), { method: "POST", headers: { authorization: r.request().headers().authorization, "content-type": "application/json" }, body: r.request().postData() }); directas.n++; await r.fulfill({ status: x.status, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: Buffer.from(await x.arrayBuffer()) }); });
  await page.route(`http://127.0.0.1:${puerto}/`, async (r) => { const x = await r.fetch(); const h = (await x.text()).replace(/(firebase-firestore-compat\.js"><\/script>)/, `$1<script>${EMU}</script>`); await r.fulfill({ response: x, body: h }); });
  const t = Date.now(); await page.goto(`http://127.0.0.1:${puerto}/`);
  return { ctx, page, errores, t };
}
export async function entrar(page) {
  await page.getByText("Continuar con Google").waitFor({ timeout: 60000 });
  await page.evaluate(([c, k]) => firebase.auth().signInWithEmailAndPassword(c, k), [CORREO, CLAVE]);
}
export const listo = (page) => page.getByRole("heading", { name: "Centro de mando" }).waitFor({ timeout: 180000 });
