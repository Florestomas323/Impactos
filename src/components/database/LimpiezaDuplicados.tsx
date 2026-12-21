// ═══ LIMPIEZA DE DUPLICADOS — Configuración (Distribuidor) ═════════════════
// Orden obligatorio: revisar → descargar respaldo → confirmar. Las copias van a la
// papelera (no se borra nada) y la limpieza se puede deshacer desde aquí.
import { useMemo, useState } from "react";
import { aplicarLimpieza, deshacerLimpieza, lotesDeLimpieza, planLimpieza } from "../../services/duplicados";

const NOMBRE: Record<string, string> = { agregados: "Clientes", prospectos: "Prospección", distribucion: "Distribución", referidos: "Referidos" };
const btn = "w-full px-4 py-3 rounded-xl text-sm font-bold border disabled:text-slate-400 disabled:bg-slate-50 disabled:border-slate-200";

export function LimpiezaDuplicados({ state, setState, listo, leerNube }: {
  state: any; setState: (fn: (s: any) => any) => void; listo: boolean; leerNube: () => Promise<Record<string, any>>;
}) {
  const [abierto, setAbierto] = useState(false);
  const [respaldo, setRespaldo] = useState("");
  const [guardado, setGuardado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState("");
  const plan = useMemo(() => (abierto ? planLimpieza(state) : null), [abierto, state]);
  const lotes = useMemo(() => (abierto ? lotesDeLimpieza(state) : []), [abierto, state]);
  const n = (x: number) => x.toLocaleString("es-US");

  const descargar = async () => {
    setOcupado(true); setMsg("");
    try {
      // Todos los documentos tal como están en el servidor + lo que tiene este aparato.
      const nube = await leerNube();
      if (!Object.keys(nube).length) throw new Error("la nube no devolvió documentos");
      const fecha = new Date().toISOString();
      const blob = new Blob([JSON.stringify({ tipo: "respaldo-impactos", version: 1, fecha, nube, aparato: state })], { type: "application/json" });
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      const archivo = `ImpactOS_respaldo_${fecha.slice(0, 19).replace(/[:T]/g, "-")}.json`;
      a.href = url; a.download = archivo; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setRespaldo(`${archivo} · ${(blob.size / 1048576).toFixed(1)} MB · ${Object.keys(nube).length} documentos`);
    } catch (e: any) { setMsg("No se pudo hacer el respaldo: " + (e?.message || e) + ". No se cambió nada."); }
    setOcupado(false);
  };
  const limpiar = () => {
    if (!plan?.copias || !respaldo || !guardado || !listo) return;
    if (!window.confirm(`Se unirán ${n(plan.copias)} copias con su registro principal y pasarán a la papelera. ¿Continuar?`)) return;
    const fecha = new Date().toISOString();
    setState((s) => aplicarLimpieza(s, fecha, fecha));
    setMsg(`Listo: ${n(plan.copias)} copias pasaron a la papelera. Deja la app abierta un minuto para que termine de guardar.`);
    setRespaldo(""); setGuardado(false);
  };
  const deshacer = (lote: string, copias: number) => {
    if (!window.confirm(`¿Sacar de la papelera las ${n(copias)} copias de esa limpieza?`)) return;
    setState((s) => deshacerLimpieza(s, lote, new Date().toISOString()));
    setMsg(`${n(copias)} registros restaurados.`);
  };

  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm border border-[#e8edf3]">
      <div className="text-base font-bold text-[#1f2d3d] mb-1">Limpiar duplicados por teléfono</div>
      <div className="text-sm text-slate-500 mb-3">Une las copias del mismo cliente dentro de cada sección. Conserva el registro más completo y manda las copias a la papelera.</div>
      {!abierto && <button onClick={() => setAbierto(true)} className={btn + " text-[#5b21b6] bg-white border-[#e5def4]"}>Revisar duplicados (no cambia nada)</button>}
      {plan && <>
        <table className="w-full text-sm mb-3">
          <thead><tr className="text-left text-slate-500"><th className="py-1">Sección</th><th className="text-right">Activos</th><th className="text-right">Copias</th><th className="text-right">Quedarán</th></tr></thead>
          <tbody>{plan.secciones.map((s) => <tr key={s.seccion} className="border-t border-slate-100 text-[#1f2d3d]">
            <td className="py-1.5">{NOMBRE[s.seccion]}</td><td className="text-right">{n(s.activos)}</td>
            <td className="text-right font-bold">{n(s.copias)}</td><td className="text-right">{n(s.activos - s.copias)}</td></tr>)}</tbody>
        </table>
        {plan.aRevisar > 0 && <details className="text-sm text-slate-500 mb-3">
          <summary className="cursor-pointer">{n(plan.aRevisar)} coincidencias no se tocarán: mismo teléfono con otro nombre, o copias con citas o referidos propios</summary>
          <div className="max-h-48 overflow-auto mt-2 text-xs">{plan.secciones.flatMap((s) => s.revisar.slice(0, 100).map((r) =>
            <div key={s.seccion + r.telefono} className="py-1 border-t border-slate-100">{NOMBRE[s.seccion]} · {r.telefono} · {r.nombres.join(" / ")} · {r.motivo}</div>))}</div>
        </details>}
        {plan.copias === 0 ? <div className="text-sm text-slate-500">No hay copias que limpiar.</div> : <div className="space-y-2">
          {!listo && <div className="text-sm font-bold text-red-600">Hay un aviso de conexión o guardado pendiente. Resuélvelo antes de limpiar.</div>}
          <button onClick={descargar} disabled={ocupado || !listo} className={btn + " text-[#5b21b6] bg-white border-[#e5def4]"}>{ocupado ? "Preparando respaldo…" : "1. Descargar respaldo completo"}</button>
          {respaldo && <label className="flex items-start gap-2 text-sm text-[#1f2d3d]">
            <input type="checkbox" className="mt-1" checked={guardado} onChange={(e) => setGuardado(e.target.checked)} />
            <span>Ya vi el archivo guardado en mi aparato: {respaldo}</span></label>}
          <button onClick={limpiar} disabled={!respaldo || !guardado || !listo} className={btn + " text-amber-700 bg-amber-50 border-amber-200"}>2. Limpiar {n(plan.copias)} copias</button>
        </div>}
        {lotes.map((l) => <button key={l.lote} onClick={() => deshacer(l.lote, l.copias)} disabled={!listo} className={btn + " mt-2 text-slate-700 bg-white border-slate-200"}>Deshacer la limpieza del {new Date(l.lote).toLocaleString("es-US")} ({n(l.copias)})</button>)}
      </>}
      {msg && <div role="status" className="mt-3 text-sm font-bold text-[#1f2d3d]">{msg}</div>}
    </div>
  );
}
