// ═══ Handler común de /api/hycite/* (Fase 1, SOLO MOCK) ════════════════════
// Toda la lógica vive en ./puenteCore.js (probada). Aquí solo se conecta con
// Vercel y firebase-admin. Apagado por defecto: sin IMPACTOS_PUENTE_HABILITADO
// = "true" responde 503 "integracion_no_activada" sin tocar Firebase ni el puente.
//
// Variables SOLO de servidor (Vercel, proyecto de PRUEBA):
//   IMPACTOS_PUENTE_HABILITADO=true
//   IMPACTOS_PUENTE_URL=https://<puente>.up.railway.app
//   IMPACTOS_PUENTE_TOKEN=<token de servicio, nunca en el chat ni en el repo>
//   IMPACTOS_PUENTE_TIMEOUT_MS=4000 (opcional)
//   FIREBASE_SERVICE_ACCOUNT (el mismo que usa /api/users)
import admin from "firebase-admin";
import { atender, leerConfig } from "./puenteCore.js";

function initAdmin() {
  if (admin.apps.length) return;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_IMPACTOS;
  if (!raw) throw new Error("Falta FIREBASE_SERVICE_ACCOUNT");
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
}

export function crearHandler(recurso) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!leerConfig(process.env).habilitado) return res.status(503).json({ ok: false, estado: "integracion_no_activada" });
    try {
      initAdmin();
      const out = await atender(recurso, {
        method: req.method,
        authorization: req.headers.authorization,
        env: process.env,
        deps: {
          fetch: globalThis.fetch,
          now: () => new Date(),
          verifyIdToken: (t) => admin.auth().verifyIdToken(t, true),
          leerUsuario: async (uid) => { const s = await admin.firestore().collection("users").doc(uid).get(); return s.exists ? s.data() : null; },
          log: (e) => console.log(JSON.stringify(e)),
          alerta: (e) => console.error(JSON.stringify({ ...e, alerta: true })),
        },
      });
      return res.status(out.status).json(out.body);
    } catch {
      console.error(JSON.stringify({ fuente: "hycite", recurso, estado: "error_interno" }));
      return res.status(500).json({ ok: false, estado: "puente_no_disponible" });
    }
  };
}
