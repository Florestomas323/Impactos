// ═══ COLA DE GUARDADO: sube fragmentos sin ciclos ni reintentos a ciegas ═══
//  • Solo se sube lo que cambió respecto a lo último visto en la nube.
//  • Un documento que no cabe NO se envía: se avisa.
//  • Si un guardado falla, se detiene. Vuelve a intentar solo cuando la persona hace un
//    cambio o toca "Reintentar"; lo que llega de la nube nunca dispara un reintento.
//  • Freno: demasiadas subidas automáticas seguidas (p. ej. otro aparato con la versión
//    vieja abierta) también detienen el guardado automático.
import { Asignacion, asignacionDesdeDocs, bytesDoc, conCache, jsonCanonico, parseIdDoc, partirEstado, TOPE_ENVIO } from "./fragmentos";

export type Falla = { tipo: "tamano" | "permiso" | "otro" | "ciclo"; ids: string[]; error?: any };
type Pendiente = { id: string; previo: string | undefined; json: string; bytes: number };
export const LOTE_BYTES = 3_000_000;          // por escritura agrupada (Firestore admite 10 MB por petición)
export const MAX_AUTO = 8, VENTANA_AUTO = 120_000;

export function crearGuardado(op: {
  escribir: (docs: Array<[string, any]>) => Promise<void>;   // todo o nada
  alFallar: (f: Falla) => void;
  alGuardar?: () => void;
  ahora?: () => number;
}) {
  const ahora = op.ahora || (() => Date.now());
  const visto: Record<string, string> = {};         // último contenido visto o enviado, por documento
  const rechazado: Record<string, string> = {};     // contenido que ya falló: no se repite
  let asignacion: Asignacion = {};
  let pausado = false;
  let autos: number[] = [];
  let cola: Promise<void> = Promise.resolve();

  async function enviar(lotes: Pendiente[][]) {
    for (let i = 0; i < lotes.length; i++) {
      try { await op.escribir(lotes[i].map((p) => [p.id, JSON.parse(p.json)] as [string, any])); }
      catch (error: any) {
        pausado = true;
        // Este lote y los que faltaban quedan sin guardar.
        const fallidos = lotes.slice(i).flat();
        fallidos.forEach((p) => {
          if (visto[p.id] !== p.json) return;
          if (p.previo === undefined) delete visto[p.id]; else visto[p.id] = p.previo;
        });
        lotes[i].forEach((p) => { rechazado[p.id] = p.json; });
        const msg = String(error?.message || "").toLowerCase(), code = String(error?.code || "");
        const tipo = code === "permission-denied" ? "permiso" : /exceed|size|bytes|too large/.test(msg) ? "tamano" : "otro";
        op.alFallar({ tipo, ids: lotes[i].map((p) => p.id), error });
        return;
      }
      lotes[i].forEach((p) => { if (rechazado[p.id]) delete rechazado[p.id]; });
    }
    if (!pausado && !Object.keys(rechazado).length) op.alGuardar?.();
  }

  return {
    // Documentos que llegaron de la nube. Devuelve el mapa de las secciones tocadas, o null.
    recibir(docs: Record<string, any>): Record<string, any> | null {
      const secs = new Set<string>(); const sueltos = new Set<string>();
      Object.keys(docs).forEach((id) => {
        const json = jsonCanonico(docs[id]);
        if (json === visto[id]) return;
        visto[id] = json;
        const p = parseIdDoc(id); if (p) secs.add(p.sec); else sueltos.add(id);
      });
      if (!secs.size && !sueltos.size) return null;
      const mapa: Record<string, any> = {};
      Object.keys(visto).forEach((id) => {
        const p = parseIdDoc(id);
        if (p ? secs.has(p.sec) : sueltos.has(id)) mapa[id] = JSON.parse(visto[id]);
      });
      asignacion = { ...asignacion, ...asignacionDesdeDocs(mapa) };
      return mapa;
    },

    // porUsuario = el cambio lo hizo una persona (no lo trajo la nube).
    // Devuelve cuántos documentos se mandaron.
    guardar(estado: any, porUsuario: boolean): number {
      if (!porUsuario && pausado) return 0;
      const r = partirEstado(estado, asignacion);
      asignacion = r.asignacion;
      const pend: Pendiente[] = []; const grandes: string[] = [];
      Object.keys(r.docs).forEach((id) => {
        const json = jsonCanonico(r.docs[id], conCache(id));
        if (json === visto[id] || json === rechazado[id]) return;
        const bytes = bytesDoc(r.docs[id], conCache(id));
        if (bytes > TOPE_ENVIO) { rechazado[id] = json; grandes.push(id); return; }
        pend.push({ id, previo: visto[id], json, bytes });
      });
      if (grandes.length) op.alFallar({ tipo: "tamano", ids: grandes });
      if (!pend.length) return 0;
      if (porUsuario) { pausado = false; autos = []; }
      else {
        const t = ahora();
        autos = autos.filter((x) => t - x < VENTANA_AUTO); autos.push(t);
        if (autos.length > MAX_AUTO) { pausado = true; op.alFallar({ tipo: "ciclo", ids: pend.map((p) => p.id) }); return 0; }
      }
      // Primero los documentos que crecen: si algo se corta, un registro que cambia de
      // fragmento queda repetido (se une al leer), nunca ausente.
      const crece = (p: Pendiente) => p.json.length - (p.previo?.length || 0);
      pend.sort((a, b) => crece(b) - crece(a));
      const lotes: Pendiente[][] = []; let peso = Infinity;
      pend.forEach((p) => {
        visto[p.id] = p.json;
        if (peso + p.bytes > LOTE_BYTES) { lotes.push([]); peso = 0; }
        lotes[lotes.length - 1].push(p); peso += p.bytes;
      });
      cola = cola.then(() => enviar(lotes));
      return pend.length;
    },

    reintentar() { pausado = false; autos = []; Object.keys(rechazado).forEach((k) => delete rechazado[k]); },
    pausado: () => pausado,
    espera: () => cola,
  };
}
