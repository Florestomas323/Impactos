// ═══ SINCRONIZACIÓN: fusión de lo local con lo que llega de la nube ════════
// Todo aquí es IDEMPOTENTE: fusionar dos veces lo mismo da el mismo resultado, y
// el mismo registro leído dos veces nunca se convierte en dos clientes.
import { ACCESS_V2 } from "../config/flags";
import { asList } from "./assignments";
import { unirHistorial } from "../utils/history";

const lst = ACCESS_V2 ? asList : (v: any) => v || [];

// ── Fusión protectora por cliente: historial y notas NUNCA se pierden. ─────
export function mergeClienteBase(loc: any, rem: any): any {
  if (!loc) return rem; if (!rem) return loc;
  const m: any = { ...loc, ...rem }; // escalares: manda lo remoto (última edición)
  m.historial = unirHistorial(loc.historial, rem.historial);
  // "notas" tiene DOS formatos según la antigüedad: texto plano o arreglo
  // [{texto,fecha,agente}]. Se respeta el formato; jamás se parte un texto en letras.
  const lN = loc.notas, rN = rem.notas;
  if (Array.isArray(lN) || Array.isArray(rN)) {
    const arrL = Array.isArray(lN) ? lN : [], arrR = Array.isArray(rN) ? rN : [];
    const vistosN = new Set(); const unidas: any[] = [];
    [...arrR, ...arrL].forEach((x) => {
      if (!x || typeof x !== "object" || !(x.texto || "").trim()) return;
      const k = (x.fecha || "") + "|" + x.texto;
      if (vistosN.has(k)) return; vistosN.add(k); unidas.push(x);
    });
    unidas.sort((a, b) => String(a.fecha || "").localeCompare(String(b.fecha || "")));
    m.notas = unidas;
  } else if ((lN || "") && (rN || "") && lN !== rN) {
    m.notas = String(rN).includes(String(lN)) ? rN : String(lN).includes(String(rN)) ? lN : (rN + "\n" + lN);
  } else m.notas = rN || lN || "";
  // Papelera: si solo una versión está eliminada, decide la más reciente (así se puede
  // restaurar). Sin fechas para comparar, gana "eliminado", como siempre.
  const aL = String(loc.actualizado || ""), aR = String(rem.actualizado || "");
  m.eliminado = !!loc.eliminado !== !!rem.eliminado && aL && aR && aL !== aR
    ? !!(aL > aR ? loc : rem).eliminado
    : !!(loc.eliminado || rem.eliminado);
  const ul = [loc.ultimo_llamado || "", rem.ultimo_llamado || ""].sort();
  if (ul[1]) m.ultimo_llamado = ul[1];
  if (loc.referidos || rem.referidos) {
    // anfitriones: gana la versión con MÁS información en sus referidos
    const peso = (arr: any) => (arr || []).reduce((t: number, r: any) => t + lst(r.historial).length + ((r.notas || "").length ? 1 : 0), 0) + (arr || []).length;
    m.referidos = peso(loc.referidos) > peso(rem.referidos) ? loc.referidos : rem.referidos;
  }
  return m;
}

export function mergeBase(local: any, remoto: any): any {
  if (!Array.isArray(remoto)) return remoto;
  if (!Array.isArray(local) || !local.length) return remoto;
  const locById: Record<string, any> = {}; local.forEach((c) => { if (c && c.id != null) locById[String(c.id)] = c; });
  const vistos = new Set<string>();
  const out = remoto.map((r) => {
    const id = String(r && r.id); vistos.add(id);
    return mergeClienteBase(locById[id], r);
  });
  // Locales que lo remoto aún no tiene (recién creados, subida pendiente). Los
  // eliminados NO se re-agregan: así se respeta el vaciado de papelera remoto.
  local.forEach((c) => { if (c && c.id != null && !vistos.has(String(c.id)) && !c.eliminado) out.push(c); });
  return out;
}

// ── IDs repetidos ──────────────────────────────────────────────────────────
// ANTES: cualquier id repetido recibía un id NUEVO al azar. Eso servía para un bug
// viejo (dos clientes DISTINTOS con el mismo id numérico), pero cuando la nube quedaba
// a medias y el MISMO registro venía en dos fragmentos, cada lectura fabricaba un
// duplicado permanente, y cada aparato uno diferente. AHORA:
//  • mismo id y mismo cliente → es una copia: se une en uno solo.
//  • mismo id y cliente distinto → id derivado del contenido: siempre el mismo, en
//    todos los aparatos y en todas las lecturas.
const texto = (v: any) => String(v ?? "").toLowerCase().trim().replace(/\s+/g, " ");
export const tel10 = (v: any) => { const d = String(v ?? "").replace(/\D/g, ""); return d.length > 10 ? d.slice(-10) : d; };
export const nombreDe = (c: any) => texto(c?.nombre || c?.anfitrion);
export const telefonoDe = (c: any) => tel10(c?.telefono || c?.anfitrion_telefono);

// Los ids de genId() (src/utils/ids.ts) no chocan entre sí; los numéricos viejos sí.
const esIdUnico = (id: string) => /^[0-9a-z]+-[0-9a-z]+-[0-9a-z]+(~|$)/.test(id);
function mismoRegistro(a: any, b: any): boolean {
  if (esIdUnico(String(a.id))) return true;
  const tA = telefonoDe(a), tB = telefonoDe(b), nA = nombreDe(a), nB = nombreDe(b);
  if (tA && tA === tB) return true;
  if (nA && nA === nB) return true;
  return !(tA || nA) || !(tB || nB);
}
export function huella(s: string): string {   // cyrb53
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const sinId = (id: any) => id === undefined || id === null || id === "";

export function resolverRepetidos(lista: any): any {
  if (!Array.isArray(lista)) return lista;
  const pos = new Map<string, number>(); const out: any[] = [];
  let cambio = false;
  const unir = (i: number, b: any) => {
    const a = out[i];
    // La más reciente manda en los datos; historial y notas se unen.
    out[i] = String(b.actualizado || "") > String(a.actualizado || "") ? mergeClienteBase(a, b) : mergeClienteBase(b, a);
    cambio = true;
  };
  lista.forEach((item) => {
    if (!item || typeof item !== "object") { out.push(item); return; }
    let x = item;
    if (sinId(x.id)) { x = { ...x, id: "sinid-" + huella(JSON.stringify([nombreDe(x), telefonoDe(x), x.creado || "", x.direccion || "", x.cuenta || ""])) }; cambio = true; }
    let i = pos.get(String(x.id));
    if (i !== undefined && !mismoRegistro(out[i], x)) {
      x = { ...x, id: x.id + "~" + huella(nombreDe(x) + "|" + telefonoDe(x)) }; cambio = true;
      i = pos.get(String(x.id));
    }
    if (i !== undefined) { unir(i, x); return; }
    pos.set(String(x.id), out.length); out.push(x);
  });
  return cambio ? out : lista;
}
// Agenda y demás listas: mismo id único = misma entrada; se deja la más reciente.
export function resolverRepetidosSimples(lista: any[]): any[] {
  const pos = new Map<string, number>(); const out: any[] = [];
  lista.forEach((x) => {
    const id = x && typeof x === "object" && !sinId(x.id) ? String(x.id) : "";
    const i = id && esIdUnico(id) ? pos.get(id) : undefined;
    if (i === undefined) { if (id) pos.set(id, out.length); out.push(x); return; }
    if (String(x.actualizado || "") > String(out[i].actualizado || "")) out[i] = x;
  });
  return out.length === lista.length ? lista : out;
}
export function repararIdsEstado(estado: any): any {
  if (!estado || typeof estado !== "object") return estado;
  let nuevo = estado;
  ["agregados", "prospectos", "distribucion", "referidos"].forEach((sec) => {
    const l = resolverRepetidos(estado[sec]);
    if (l !== estado[sec]) nuevo = { ...nuevo, [sec]: l };
  });
  return nuevo;
}
