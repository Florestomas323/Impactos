// ═══ COLA DE GUARDADO: sube fragmentos sin ciclos ni reintentos a ciegas ═══
//  • Solo se sube lo que cambió respecto a lo último visto en la nube.
//  • Un documento que no cabe NO se envía: se avisa.
//  • Si un guardado falla, se detiene. Vuelve a intentar solo cuando la persona hace un
//    cambio o toca "Reintentar"; lo que llega de la nube nunca dispara un reintento.
//  • Freno: demasiadas subidas automáticas seguidas (p. ej. otro aparato con la versión
//    vieja abierta) también detienen el guardado automático.
//  • De cada documento se recuerda una firma corta y se COMPARTEN sus registros con el
//    estado de la app: no hay una segunda copia de la base en la memoria del teléfono.
//  • Secciones DIFERIDAS (se cargan al abrirlas): solo se guardan si estado._listas dice que
//    ya están completas. Sin esa marca NUNCA se escriben, tengan lo que tengan.
//  • Secciones PESADAS (sin escucha permanente): cada escritura lleva la firma de lo último
//    visto en la nube. Si allá ya cambió, no se pisa: se fusiona y se vuelve a guardar.
import { Asignacion, asignacionDesdeDocs, bytesDoc, conCache, jsonCanonico, parseIdDoc, partirEstado, TOPE_ENVIO } from "./fragmentos";
import { firmaDoc, mismoContenido } from "./huellas";
import { unirDocs } from "./fragmentos";

export type Falla = { tipo: "tamano" | "permiso" | "otro" | "ciclo"; ids: string[]; error?: any };
// `registros`: solo en documentos cuyos registros son inmutables. En los demás (cobranza,
// configuración) la firma ES el texto completo, para que un cambio en su sitio no lo altere.
type Copia = { firma: string; largo: number; registros?: any };
type Pendiente = { id: string; previo: Copia | undefined; copia: Copia; bytes: number };
function copiar(id: string, payload: any): Copia {
  if (!conCache(id)) { const json = jsonCanonico(payload); return { firma: json, largo: json.length }; }
  const f = firmaDoc(payload);
  return { firma: f.h, largo: f.largo, registros: payload };
}
const leer = (c: Copia) => (c.registros !== undefined ? c.registros : JSON.parse(c.firma));
// Lo que se envía va aparte y sin `undefined` (Firestore no lo admite).
const paraEnviar = (c: Copia) => JSON.parse(c.registros !== undefined ? JSON.stringify(c.registros) : c.firma);
export const LOTE_BYTES = 3_000_000;          // por escritura agrupada (Firestore admite 10 MB por petición)
export const MAX_AUTO = 8, VENTANA_AUTO = 120_000;

export function crearGuardado(op: {
  // todo o nada. `esperadas`: firma que debe tener hoy cada documento pesado ("" = no existe).
  escribir: (docs: Array<[string, any]>, esperadas: Record<string, string>) => Promise<void>;
  diferidas?: string[];
  pesadas?: string[];
  alDesfase?: (nuevos: Record<string, any>) => void;        // la nube cambió: hay que fusionar
  alPendiente?: (registros: any[]) => void;                 // cambios de secciones pesadas aún sin confirmar
  alFallar: (f: Falla) => void;
  alGuardar?: () => void;
  ahora?: () => number;
}) {
  const ahora = op.ahora || (() => Date.now());
  const visto: Record<string, Copia> = {};          // último contenido visto o enviado, por documento
  const nube: Record<string, Copia> = {};           // último contenido CONFIRMADO en la nube
  const diferidas = op.diferidas || [], pesadas = op.pesadas || [];
  const esPesada = (id: string) => { const p = parseIdDoc(id); return !!p && pesadas.includes(p.sec); };
  let desfases = 0;                                 // seguidos, sin un guardado bueno en medio
  let vuelta = 0;                                   // cambia cuando un desfase anula lo que estaba en cola
  const rechazado: Record<string, string> = {};     // firma de lo que ya falló: no se repite
  let asignacion: Asignacion = {};
  let pausado = false;
  let autos: number[] = [];
  let cola: Promise<void> = Promise.resolve();

  const mapaDe = (sec: string, de: Record<string, Copia>) => {
    const m: Record<string, any> = {};
    Object.keys(de).forEach((id) => { if (parseIdDoc(id)?.sec === sec) m[id] = leer(de[id]); });
    return m;
  };

  async function enviar(lotes: Pendiente[][], miVuelta: number) {
    for (let i = 0; i < lotes.length; i++) {
      if (miVuelta !== vuelta) return;
      try {
        const esperadas: Record<string, string> = {};
        lotes[i].forEach((p) => { if (esPesada(p.id)) esperadas[p.id] = nube[p.id]?.firma || ""; });
        await op.escribir(lotes[i].map((p) => [p.id, paraEnviar(p.copia)] as [string, any]), esperadas);
        desfases = 0;
        lotes[i].forEach((p) => { nube[p.id] = p.copia; });
      }
      catch (error: any) {
        if (error?.code === "desfase" && op.alDesfase) {
          // Nada de este lote se escribió. Se olvida lo que estaba en cola y se compara de nuevo.
          vuelta++;
          Object.keys(visto).forEach((id) => { if (visto[id] !== nube[id]) { if (nube[id]) visto[id] = nube[id]; else delete visto[id]; } });
          if (++desfases > 6) { pausado = true; op.alFallar({ tipo: "ciclo", ids: lotes[i].map((p) => p.id) }); return; }
          op.alDesfase(error.nuevos || {});
          return;
        }
        pausado = true;
        // Este lote y los que faltaban quedan sin guardar.
        const fallidos = lotes.slice(i).flat();
        fallidos.forEach((p) => {
          if (visto[p.id] !== p.copia) return;
          if (p.previo === undefined) delete visto[p.id]; else visto[p.id] = p.previo;
        });
        lotes[i].forEach((p) => { rechazado[p.id] = p.copia.firma; });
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
    // `simples`: ya vienen como copia simple (leerPartes); no se duplican otra vez.
    recibir(docs: Record<string, any>, simples = false): Record<string, any> | null {
      const secs = new Set<string>(); const sueltos = new Set<string>();
      Object.keys(docs).forEach((id) => {
        const copia = copiar(id, docs[id]);
        if (copia.firma === visto[id]?.firma) { nube[id] = visto[id]; return; }
        // Los objetos que arma Firestore ocupan varias veces más que los de JSON.parse.
        if (!simples && copia.registros !== undefined) copia.registros = JSON.parse(JSON.stringify(copia.registros));
        visto[id] = copia; nube[id] = copia;
        const p = parseIdDoc(id); if (p) secs.add(p.sec); else sueltos.add(id);
      });
      if (!secs.size && !sueltos.size) return null;
      const mapa: Record<string, any> = {};
      Object.keys(visto).forEach((id) => {
        const p = parseIdDoc(id);
        if (p ? secs.has(p.sec) : sueltos.has(id)) mapa[id] = leer(visto[id]);
      });
      asignacion = { ...asignacion, ...asignacionDesdeDocs(mapa) };
      return mapa;
    },

    // Llegaron versiones nuevas de documentos de una sección pesada ya abierta.
    actualizar(sec: string, docs: Record<string, any>): { base: any[]; remoto: any[] } | null {
      const cambian = Object.keys(docs).filter((id) => parseIdDoc(id)?.sec === sec);
      const copias = cambian.map((id) => [id, copiar(id, docs[id])] as [string, Copia]).filter(([id, c]) => c.firma !== nube[id]?.firma);
      if (!copias.length) return null;
      const base = unirDocs(mapaDe(sec, nube))[sec] || [];
      copias.forEach(([id, c]) => { nube[id] = c; visto[id] = c; });
      asignacion = { ...asignacion, ...asignacionDesdeDocs(mapaDe(sec, nube)) };
      return { base, remoto: unirDocs(mapaDe(sec, nube))[sec] || [] };
    },
    // La sección completa tal como está en la nube (mismos objetos que se recuerdan aquí).
    lista(sec: string): any[] { return unirDocs(mapaDe(sec, nube))[sec] || []; },
    firmas(sec: string): Record<string, string> {
      const out: Record<string, string> = {};
      Object.keys(nube).forEach((id) => { if (parseIdDoc(id)?.sec === sec) out[id] = nube[id].firma; });
      return out;
    },

    // porUsuario = el cambio lo hizo una persona (no lo trajo la nube).
    // Devuelve cuántos documentos se mandaron.
    guardar(completo: any, porUsuario: boolean): number {
      if (!porUsuario && pausado) return 0;
      const { _listas = {}, ...estado } = completo || {};
      diferidas.forEach((sec) => { if (!_listas[sec]) delete estado[sec]; });
      const r = partirEstado(estado, asignacion);
      asignacion = r.asignacion;
      const pend: Pendiente[] = []; const grandes: string[] = [];
      Object.keys(r.docs).forEach((id) => {
        const copia = copiar(id, r.docs[id]);
        if (copia.firma === visto[id]?.firma || copia.firma === rechazado[id]) return;
        const bytes = bytesDoc(r.docs[id], conCache(id));
        if (bytes > TOPE_ENVIO) { rechazado[id] = copia.firma; grandes.push(id); return; }
        pend.push({ id, previo: visto[id], copia, bytes });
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
      const crece = (p: Pendiente) => p.copia.largo - (p.previo?.largo || 0);
      pend.sort((a, b) => crece(b) - crece(a));
      const lotes: Pendiente[][] = []; let peso = Infinity;
      pend.forEach((p) => {
        visto[p.id] = p.copia;
        if (peso + p.bytes > LOTE_BYTES) { lotes.push([]); peso = 0; }
        lotes[lotes.length - 1].push(p); peso += p.bytes;
      });
      const pesados = pend.filter((p) => esPesada(p.id));
      if (pesados.length && op.alPendiente) {
        // Solo los registros que cambiaron respecto a la nube, no la sección entera.
        const previos = new Map<string, any>();
        pesadas.forEach((sec) => Object.values(mapaDe(sec, nube)).forEach((l) => (Array.isArray(l) ? l : []).forEach((c) => { if (c?.id != null) previos.set(String(c.id), c); })));
        op.alPendiente(pesados.flatMap((p) => (Array.isArray(r.docs[p.id]) ? r.docs[p.id] : [])).filter((c: any) => c?.id != null && !(previos.has(String(c.id)) && mismoContenido(previos.get(String(c.id)), c))));
      }
      const miVuelta = vuelta;
      cola = cola.then(() => enviar(lotes, miVuelta));
      return pend.length;
    },

    reintentar() { pausado = false; desfases = 0; autos = []; Object.keys(rechazado).forEach((k) => delete rechazado[k]); },
    pausado: () => pausado,
    espera: () => cola,
  };
}
