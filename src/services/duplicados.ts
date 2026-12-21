// ═══ LIMPIEZA DE DUPLICADOS por teléfono, dentro de cada sección ═══════════
// No borra: une la información en el registro que se conserva y manda las copias a la
// papelera, marcadas con el lote de limpieza para poder deshacerlo.
import { mergeClienteBase, nombreDe, telefonoDe } from "./sincronizacion";
import { asList } from "./assignments";

export const SECCIONES_LIMPIEZA = ["agregados", "prospectos", "distribucion", "referidos"] as const;
export type Grupo = { telefono: string; conservar: any; copias: any[] };
export type PlanSeccion = { seccion: string; activos: number; grupos: Grupo[]; copias: number; revisar: Array<{ telefono: string; ids: string[]; nombres: string[]; motivo: string }>; aRevisar: number };
export type PlanLimpieza = { secciones: PlanSeccion[]; copias: number; aRevisar: number };

const vacio = (v: any) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
const REFS = (c: any) => asList(c?.referidos);

// Registros que otras partes de la app señalan por id: nunca se mandan a la papelera.
function idsReferenciados(estado: any): Set<string> {
  const s = new Set<string>();
  asList(estado?.appts).forEach((a: any) => [a?._clienteId, a?.sourceRecordId].forEach((x) => { if (!vacio(x)) s.add(String(x)); }));
  Object.keys(estado?.cobranza?.clientesData || {}).forEach((k) => s.add(k));
  return s;
}
function completitud(c: any): number {
  const campos = Object.keys(c).filter((k) => !vacio(c[k]) && c[k] !== false && !["id", "creado", "actualizado", "estado"].includes(k)).length;
  return (c.venta ? 1000 : 0) + asList(c.historial).length * 20 + (Array.isArray(c.notas) ? c.notas.length : c.notas ? 1 : 0) * 10
    + REFS(c).length * 5 + (c.estado && c.estado !== "sin_estado" ? 5 : 0) + campos;
}

export function planLimpieza(estado: any): PlanLimpieza {
  const refs = idsReferenciados(estado);
  const secciones = SECCIONES_LIMPIEZA.map((seccion) => {
    const activos = asList(estado?.[seccion]).filter((c: any) => c && typeof c === "object" && !c.eliminado);
    const porTel = new Map<string, any[]>();
    activos.forEach((c: any) => { const t = telefonoDe(c); if (t.length === 10) porTel.set(t, [...(porTel.get(t) || []), c]); });
    const grupos: Grupo[] = []; const revisar: PlanSeccion["revisar"] = [];
    porTel.forEach((todos, telefono) => {
      if (todos.length < 2) return;
      // Mismo teléfono con OTRO nombre puede ser un familiar: se informa, no se toca.
      const porNombre = new Map<string, any[]>();
      todos.forEach((c) => porNombre.set(nombreDe(c), [...(porNombre.get(nombreDe(c)) || []), c]));
      const pendientes: any[] = []; let motivo = "";
      if (porNombre.size > 1) motivo = "mismo teléfono, nombres distintos";
      porNombre.forEach((mismos) => {
        const orden = [...mismos].sort((a, b) =>
          Number(refs.has(String(b.id))) - Number(refs.has(String(a.id)))
          || completitud(b) - completitud(a)
          || String(b.actualizado || b.creado || "").localeCompare(String(a.actualizado || a.creado || ""))
          || String(a.id).localeCompare(String(b.id)));
        const conservar = orden[0];
        const gente = new Set(REFS(conservar).map((r: any) => nombreDe(r) + "|" + telefonoDe(r)));
        const copias = orden.slice(1).filter((c) => {
          if (refs.has(String(c.id))) { motivo = motivo || "más de una copia tiene citas o cobranza"; return false; }
          if (REFS(c).some((r: any) => !gente.has(nombreDe(r) + "|" + telefonoDe(r)))) { motivo = motivo || "la copia trae otros referidos"; return false; }
          return true;
        });
        if (copias.length) grupos.push({ telefono, conservar, copias });
        pendientes.push(conservar, ...orden.slice(1).filter((c) => !copias.includes(c)));
      });
      if (pendientes.length > 1) revisar.push({ telefono, ids: pendientes.map((c) => String(c.id)), nombres: pendientes.map((c) => c.nombre || c.anfitrion || ""), motivo });
    });
    return { seccion, activos: activos.length, grupos, copias: grupos.reduce((t, g) => t + g.copias.length, 0), revisar, aRevisar: revisar.reduce((t, r) => t + r.ids.length - 1, 0) };
  });
  return { secciones, copias: secciones.reduce((t, s) => t + s.copias, 0), aRevisar: secciones.reduce((t, s) => t + s.aRevisar, 0) };
}

// Lo que el conservado no tenía, se completa con las copias; historial y notas se unen.
function unirEnConservado(conservar: any, copias: any[], fecha: string): any {
  const m = copias.reduce((acc, c) => {
    const r = mergeClienteBase(c, acc);
    Object.keys(c).forEach((k) => { if (vacio(acc[k]) && !vacio(c[k])) r[k] = c[k]; });
    if ((!acc.estado || acc.estado === "sin_estado") && c.estado) r.estado = c.estado;
    r.venta = !!(acc.venta || c.venta);
    return r;
  }, conservar);
  return { ...m, id: conservar.id, eliminado: false, actualizado: fecha };
}

export function aplicarLimpieza(estado: any, lote: string, fecha: string): any {
  const plan = planLimpieza(estado);           // siempre sobre el estado actual
  if (!plan.copias) return estado;
  const nuevo = { ...estado };
  plan.secciones.forEach(({ seccion, grupos }) => {
    if (!grupos.length) return;
    const cambios = new Map<any, any>();
    grupos.forEach((g) => {
      cambios.set(g.conservar, unirEnConservado(g.conservar, g.copias, fecha));
      g.copias.forEach((c) => cambios.set(c, { ...c, eliminado: true, duplicadoDe: g.conservar.id, limpiezaLote: lote, actualizado: fecha }));
    });
    nuevo[seccion] = estado[seccion].map((c: any) => cambios.get(c) || c);
  });
  return nuevo;
}

export function lotesDeLimpieza(estado: any): Array<{ lote: string; copias: number }> {
  const m = new Map<string, number>();
  SECCIONES_LIMPIEZA.forEach((s) => asList(estado?.[s]).forEach((c: any) => { if (c?.eliminado && c.limpiezaLote) m.set(c.limpiezaLote, (m.get(c.limpiezaLote) || 0) + 1); }));
  return [...m].map(([lote, copias]) => ({ lote, copias })).sort((a, b) => b.lote.localeCompare(a.lote));
}
export function deshacerLimpieza(estado: any, lote: string, fecha: string): any {
  const nuevo = { ...estado };
  SECCIONES_LIMPIEZA.forEach((s) => {
    if (!Array.isArray(estado?.[s])) return;
    nuevo[s] = estado[s].map((c: any) => {
      if (!c?.eliminado || c.limpiezaLote !== lote) return c;
      const { duplicadoDe, limpiezaLote, ...resto } = c;
      return { ...resto, eliminado: false, limpiezaLote: "", duplicadoDe: "", actualizado: fecha };
    });
  });
  return nuevo;
}
