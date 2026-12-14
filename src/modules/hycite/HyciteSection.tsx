// ═══ Oficina virtual Hy-Cite — Fase 1 (DATOS DE PRUEBA) ════════════════════
// Módulo aislado: App.tsx solo lo monta. Muestra cumpleaños y pagos de HOY
// (America/Chicago, calculado en el servidor). Nunca inventa datos.
import { useCallback, useEffect, useState } from "react";
import {
  pedirHycite, MENSAJE_ESTADO, formatoUSD,
  type CumpleHycite, type PagoHycite, type RespHycite, type EstadoHycite,
} from "./hyciteApi";

type Props = { getIdToken: () => Promise<string> };

export function HyciteSection({ getIdToken }: Props) {
  const [cargando, setCargando] = useState(true);
  const [estado, setEstado] = useState<EstadoHycite | null>(null);
  const [cumples, setCumples] = useState<RespHycite<CumpleHycite> | null>(null);
  const [pagos, setPagos] = useState<RespHycite<PagoHycite> | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true); setCumples(null); setPagos(null);
    const h = await pedirHycite(getIdToken, "health");
    setEstado(h.estado);
    if (h.ok) {
      const [c, p] = await Promise.all([
        pedirHycite<CumpleHycite>(getIdToken, "cumpleanos"),
        pedirHycite<PagoHycite>(getIdToken, "pagos-diarios"),
      ]);
      setCumples(c); setPagos(p);
    }
    setCargando(false);
  }, [getIdToken]);

  useEffect(() => { cargar(); }, [cargar]);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#e8edf3] flex items-center justify-between gap-3">
        <div>
          <div className="font-semibold text-[#111827]">Oficina virtual Hy-Cite</div>
          <div className="text-xs text-[#64748B]">Fase 1 · solo lectura · <span className="font-semibold text-[#a16207]">DATOS DE PRUEBA (mock)</span></div>
        </div>
        <button onClick={cargar} disabled={cargando} className="rounded-xl px-3 py-2 text-sm border border-[#E2E8F0] disabled:opacity-50">
          {cargando ? "Cargando…" : "Actualizar"}
        </button>
      </div>

      {!cargando && estado && estado !== "ok" && (
        <div role="status" className="bg-white rounded-2xl p-6 text-center shadow-sm border border-[#e8edf3] text-sm text-[#475569]">{MENSAJE_ESTADO[estado]}</div>
      )}

      {estado === "ok" && (
        <>
          <Bloque titulo="Cumpleaños de hoy" resp={cumples} cargando={cargando} vacio="Nadie cumple años hoy.">
            {(cumples?.items || []).map((c) => (
              <li key={c.clienteId} className="py-2 flex justify-between text-sm"><span>{c.nombre}</span><span className="text-[#64748B]">{c.diaMes}</span></li>
            ))}
          </Bloque>
          <Bloque titulo="Pagos de hoy" resp={pagos} cargando={cargando} vacio="No hay pagos registrados hoy."
            pie={pagos?.ok ? `Total recibido: ${formatoUSD(pagos.totalRecibidoCentavos || 0)}` : ""}>
            {(pagos?.items || []).map((p) => (
              <li key={p.pagoId} className="py-2 flex justify-between text-sm">
                <span>{p.nombre}</span>
                <span className="text-[#64748B]">{formatoUSD(p.montoCentavos)} · {p.estado}</span>
              </li>
            ))}
          </Bloque>
        </>
      )}
    </div>
  );
}

function Bloque({ titulo, resp, cargando, vacio, pie, children }: {
  titulo: string; resp: RespHycite<unknown> | null; cargando: boolean; vacio: string; pie?: string; children: any;
}) {
  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#e8edf3]">
      <div className="flex justify-between items-baseline mb-2">
        <div className="font-semibold text-[#111827]">{titulo}</div>
        {resp?.ok && <div className="text-xs text-[#64748B]">{resp.fecha} · {resp.zonaHoraria}</div>}
      </div>
      {cargando && <div className="text-sm text-[#94A3B8]">Cargando…</div>}
      {!cargando && resp && !resp.ok && <div className="text-sm text-[#475569]">{MENSAJE_ESTADO[resp.estado]}</div>}
      {!cargando && resp?.ok && (resp.items?.length ? <ul className="divide-y divide-[#f1f5f9]">{children}</ul> : <div className="text-sm text-[#94A3B8]">{vacio}</div>)}
      {!cargando && pie && <div className="mt-2 pt-2 border-t border-[#f1f5f9] text-sm font-semibold">{pie}</div>}
    </div>
  );
}
