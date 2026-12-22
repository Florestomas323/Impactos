// ═══ HUELLAS: comparar y pesar registros SIN guardar otra copia de ellos ════
// ANTES se guardaba el texto JSON completo de cada registro (y de cada lista) para saber
// si algo cambió. Con 31,000 registros eso multiplicaba la memoria y Safari en el iPhone
// cerraba la página. AHORA solo se guarda, por registro, una huella corta y su tamaño.
//
// Los registros de las bases nunca se modifican en su sitio (cada edición crea un objeto
// nuevo), así que la huella se calcula una vez por objeto. Lo demás (cobranza,
// configuración) se calcula siempre: `cache` en false.

// ── Tamaño según la fórmula de Firestore ───────────────────────────────────
export function bytesTexto(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
function contarBytes(v: any): number {
  if (v === null || v === undefined || typeof v === "boolean") return 1;
  if (typeof v === "string") return bytesTexto(v) + 1;
  if (typeof v !== "object") return 8;
  let n = 0;
  if (Array.isArray(v)) v.forEach((x) => { n += contarBytes(x); });
  else Object.keys(v).forEach((k) => { if (v[k] !== undefined) n += bytesTexto(k) + 1 + contarBytes(v[k]); });
  return n;
}
const cacheBytes = new WeakMap<object, number>();
export function bytesFirestore(v: any, cache = true): number {
  if (!cache || v === null || typeof v !== "object") return contarBytes(v);
  if (Array.isArray(v)) return v.reduce((n, x) => n + bytesFirestore(x), 0);
  let n = cacheBytes.get(v);
  if (n === undefined) { n = contarBytes(v); cacheBytes.set(v, n); }
  return n;
}

// ── JSON con las claves ordenadas ──────────────────────────────────────────
// Firestore no conserva el orden de las claves: con JSON.stringify, el mismo dato
// leído de la nube parecía distinto y se volvía a subir sin necesidad.
export function jsonCanonico(v: any): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (typeof v.toJSON === "function") return JSON.stringify(v);
  return Array.isArray(v)
    ? "[" + v.map((x) => jsonCanonico(x)).join(",") + "]"
    : "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + jsonCanonico(v[k])).join(",") + "}";
}

export function huella(s: string): string {   // cyrb53
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

type Firma = { h: string; largo: number };
const cacheFirma = new WeakMap<object, Firma>();
function firmaRegistro(v: any): Firma {
  const previa = v && typeof v === "object" ? cacheFirma.get(v) : undefined;
  if (previa) return previa;
  const json = jsonCanonico(v), f = { h: huella(json) + "." + json.length, largo: json.length };
  if (v && typeof v === "object") cacheFirma.set(v, f);
  return f;
}
export const mismoContenido = (a: any, b: any) => a === b || firmaRegistro(a).h === firmaRegistro(b).h;

// Firma de un documento de registros: cambia si cambia un registro, su orden o la cantidad.
export function firmaDoc(payload: any): Firma {
  if (!payload || typeof payload !== "object") return firmaRegistro(payload);
  const partes: string[] = []; let largo = 2;
  const sumar = (pre: string, v: any) => { const f = firmaRegistro(v); partes.push(pre + f.h); largo += pre.length + f.largo + 1; };
  if (Array.isArray(payload)) payload.forEach((x) => sumar("", x));
  else Object.keys(payload).filter((k) => payload[k] !== undefined).sort().forEach((k) => sumar(JSON.stringify(k) + ":", payload[k]));
  return { h: (Array.isArray(payload) ? "l" : "m") + partes.length + "." + largo + "." + huella(partes.join("|")), largo };
}
