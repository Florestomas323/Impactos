// Oficina virtual Hy-Cite: portal real, solo Tomas, solo lectura.
// Todo llega por /api/hycite/* (el puente responde desde su caché del día).
// La búsqueda de clientes y los productos por cliente se filtran aquí, sin llamar al portal.
import { useCallback, useEffect, useMemo, useState } from "react";
import { URL_CONECTAR_OFICINA } from "./conectar";
import {
  pedirHycite, MENSAJE_ESTADO, formatoUSD, buscarClientes, productosDe, sumaPor,
  type CumpleHycite, type PagoHycite, type ClienteHycite, type VentaHycite, type CompraHycite, type ProductoHycite,
  type RespHycite, type EstadoHycite,
} from "./hyciteApi";
type Props = { getIdToken: () => Promise<string> };
type R<T> = RespHycite<T> | null;

export function HyciteSection({ getIdToken }: Props) {
  const [cargando, setCargando] = useState(true);
  const [estado, setEstado] = useState<EstadoHycite | null>(null);
  const [cumples, setCumples] = useState<R<CumpleHycite>>(null);
  const [pagos, setPagos] = useState<R<PagoHycite>>(null);
  const [clientes, setClientes] = useState<R<ClienteHycite>>(null);
  const [cobranza, setCobranza] = useState<R<ClienteHycite>>(null);
  const [ventas, setVentas] = useState<R<VentaHycite>>(null);
  const [compras, setCompras] = useState<R<CompraHycite>>(null);
  const [productos, setProductos] = useState<R<ProductoHycite>>(null);
  const cargar = useCallback(async () => {
    setCargando(true);
    for (const s of [setCumples, setPagos, setClientes, setCobranza, setVentas, setCompras, setProductos]) s(null);
    const h = await pedirHycite(getIdToken, "health");
    setEstado(h.estado);
    if (h.ok) {
      const [c, p, cl, cb, v, co, pr] = await Promise.all([
        pedirHycite<CumpleHycite>(getIdToken, "cumpleanos"),
        pedirHycite<PagoHycite>(getIdToken, "pagos-diarios"),
        pedirHycite<ClienteHycite>(getIdToken, "clientes"),
        pedirHycite<ClienteHycite>(getIdToken, "cobranza"),
        pedirHycite<VentaHycite>(getIdToken, "ventas"),
        pedirHycite<CompraHycite>(getIdToken, "compras"),
        pedirHycite<ProductoHycite>(getIdToken, "productos"),
      ]);
      setCumples(c); setPagos(p); setClientes(cl); setCobranza(cb); setVentas(v); setCompras(co); setProductos(pr);
    }
    setCargando(false);
  }, [getIdToken]);
  useEffect(() => { cargar(); }, [cargar]);

  const nombrePorId = useMemo(() => new Map((clientes?.items || []).map((c) => [c.clienteId, c.nombre])), [clientes]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#111827]">Oficina virtual Hy-Cite</h2>
          <p className="text-sm text-[#64748B]">Datos reales de tu cuenta, solo lectura.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Nueva pestaña: ImpactOS queda abierto con su sesión; en la app de inicio de iPhone se abre en Safari. */}
          <a
            href={URL_CONECTAR_OFICINA}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="conectar-oficina-virtual"
            className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-[#111827] text-white text-sm font-semibold"
          >Conectar oficina virtual</a>
          <button onClick={cargar} disabled={cargando} className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F1F5F9] text-sm font-semibold disabled:opacity-50">Actualizar</button>
        </div>
      </div>
      {estado && estado !== "ok" && (
        <div className="bg-[#FEF9C3] border border-[#FDE68A] text-[#713F12] rounded-2xl p-4 text-sm">{MENSAJE_ESTADO[estado]}</div>
      )}
      {estado === "ok" && (
        <>
          <Resumen clientes={clientes} cobranza={cobranza} ventas={ventas} pagos={pagos} />
          <BuscarClientes clientes={clientes} productos={productos} cargando={cargando} />
          <Bloque titulo="Cobranza: saldos y atrasos" resp={cobranza} cargando={cargando} vacio="Ningún cliente con saldo pendiente."
            pie={cobranza?.ok ? `Saldo total: ${formatoUSD(total(cobranza.items, (c) => c.saldoCentavos ?? 0))} · ${cobranza.items?.length || 0} clientes` : ""}>
            {(cobranza?.items || []).slice(0, 25).map((c) => (
              <li key={c.clienteId} className="py-2 flex justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{c.nombre}</span>
                <span className="text-[#64748B] shrink-0">{formatoUSD(c.saldoCentavos ?? 0)}{atraso(c) ? " · atraso " + atraso(c) : ""}</span>
              </li>
            ))}
          </Bloque>
          <Ventas ventas={ventas} nombrePorId={nombrePorId} cargando={cargando} />
          <Bloque titulo="Compras del territorio (mes a la fecha)" resp={compras} cargando={cargando} vacio="Sin compras en el periodo."
            pie={compras?.ok ? `Total: ${formatoUSD(total(compras.items, (c) => c.actualCentavos))}` : ""}>
            {(compras?.items || []).map((c) => (
              <li key={c.compraId} className="py-2 flex justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{c.nombre} <span className="text-[#94A3B8]">· {c.distribuidor}</span></span>
                <span className="text-[#64748B] shrink-0">{formatoUSD(c.actualCentavos)}{c.anteriorCentavos !== null ? " vs " + formatoUSD(c.anteriorCentavos) : ""}</span>
              </li>
            ))}
          </Bloque>
          <Bloque titulo="Cumpleaños del mes" resp={cumples} cargando={cargando} vacio="Nadie cumple años este mes.">
            {(cumples?.items || []).map((c) => (
              <li key={c.clienteId + c.diaMes} className="py-2 flex justify-between text-sm">
                <span>{c.nombre}</span>
                <span className="text-[#64748B]">{c.diaMes}</span>
              </li>
            ))}
          </Bloque>
          <Bloque titulo="Pagos de hoy" resp={pagos} cargando={cargando} vacio="No hay pagos registrados hoy."
            pie={pagos?.ok ? "Total recibido: " + formatoUSD(pagos.totalRecibidoCentavos || 0) : ""}>
            {(pagos?.items || []).map((p) => (
              <li key={p.pagoId} className="py-2 flex justify-between text-sm">
                <span>{p.nombre}</span>
                <span className="text-[#64748B]">{formatoUSD(p.montoCentavos)} · {p.estado}</span>
              </li>
            ))}
          </Bloque>
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#e8edf3]" data-testid="recompra-pendiente">
            <div className="font-semibold text-[#111827] mb-1">Recompra y referidos</div>
            <div className="text-sm text-[#475569]">Pendiente. La oficina virtual no tiene una vista de recompra ni de referidos, y no se inventan. «Clientes con carta de Cargo de Vuelta» es otra cosa (cargos de vuelta), no recompra.</div>
          </div>
        </>
      )}
    </div>
  );
}

const total = <T,>(items: T[] | undefined, f: (x: T) => number) => (items || []).reduce((a, x) => a + f(x), 0);
const atraso = (c: ClienteHycite) => typeof c.moroso === "number" ? (c.moroso > 0 ? formatoUSD(c.moroso) : "") : (c.moroso || "");
const hora = (iso?: string) => iso ? new Date(iso).toLocaleTimeString("es-MX", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }) : "";

function Resumen({ clientes, cobranza, ventas, pagos }: { clientes: R<ClienteHycite>; cobranza: R<ClienteHycite>; ventas: R<VentaHycite>; pagos: R<PagoHycite> }) {
  const tarjetas = [
    { t: "Clientes", v: clientes?.ok ? String(clientes.items?.length || 0) : "—" },
    { t: "Con saldo", v: cobranza?.ok ? String(cobranza.items?.length || 0) : "—" },
    { t: "Órdenes en ventas", v: ventas?.ok ? String(ventas.items?.length || 0) : "—" },
    { t: "Pagos hoy", v: pagos?.ok ? String(pagos.items?.length || 0) : "—" },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="resumen-hycite">
      {tarjetas.map((x) => (
        <div key={x.t} className="bg-white rounded-2xl p-3 shadow-sm border border-[#e8edf3]">
          <div className="text-xs text-[#64748B]">{x.t}</div>
          <div className="text-xl font-bold text-[#111827]">{x.v}</div>
        </div>
      ))}
    </div>
  );
}

function BuscarClientes({ clientes, productos, cargando }: { clientes: R<ClienteHycite>; productos: R<ProductoHycite>; cargando: boolean }) {
  const [q, setQ] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);
  const resultados = useMemo(() => buscarClientes(clientes?.items || [], q), [clientes, q]);
  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#e8edf3]">
      <div className="flex justify-between items-baseline mb-2">
        <div className="font-semibold text-[#111827]">Buscar cliente</div>
        {clientes?.ok && <div className="text-xs text-[#64748B]">{clientes.items?.length || 0} clientes{clientes.actualizadoEn ? " · actualizado " + hora(clientes.actualizadoEn) : ""}</div>}
      </div>
      {cargando && <div className="text-sm text-[#94A3B8]">Cargando…</div>}
      {!cargando && clientes && !clientes.ok && <div className="text-sm text-[#475569]">{MENSAJE_ESTADO[clientes.estado]}</div>}
      {!cargando && clientes?.ok && (
        <>
          <input
            type="search" inputMode="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Nombre o número de cliente"
            className="w-full min-h-[44px] px-3 rounded-xl border border-[#e2e8f0] text-base"
            data-testid="buscar-cliente"
          />
          {q.trim() && !resultados.length && <div className="text-sm text-[#94A3B8] mt-2">Sin coincidencias.</div>}
          <ul className="divide-y divide-[#f1f5f9] mt-1">
            {resultados.map((c) => {
              const prods = productos?.ok ? productosDe(productos.items || [], c) : null;
              return (
                <li key={c.clienteId} className="py-2 text-sm">
                  <button className="w-full min-h-[44px] flex justify-between gap-3 text-left" onClick={() => setAbierto(abierto === c.clienteId ? null : c.clienteId)}>
                    <span className="min-w-0 truncate">{c.nombre} <span className="text-[#94A3B8]">· {c.clienteId}</span></span>
                    <span className="text-[#64748B] shrink-0">{formatoUSD(c.saldoCentavos ?? 0)}</span>
                  </button>
                  {abierto === c.clienteId && (
                    <div className="mt-1 rounded-xl bg-[#F8FAFC] p-3 space-y-1 text-[#475569]">
                      <div>Último pedido: {c.ultimoPedido || "sin dato"} · Nivel: {c.nivel || "sin dato"} · Estado: {c.estado || "sin dato"}</div>
                      {atraso(c) && <div>Atraso: {atraso(c)}</div>}
                      {c.emprendedor && <div>Emprendedor: {c.emprendedor}</div>}
                      <div className="font-semibold text-[#111827] pt-1">Productos</div>
                      {!productos?.ok && <div>{productos ? MENSAJE_ESTADO[productos.estado] : "Sin dato"}</div>}
                      {prods && !prods.length && <div>No aparece en los estados de actividad de la cuenta.</div>}
                      {prods?.map((p) => <div key={p.productoId}>{p.fecha ? p.fecha + " · " : ""}{p.articulos}</div>)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function Ventas({ ventas, nombrePorId, cargando }: { ventas: R<VentaHycite>; nombrePorId: Map<string, string>; cargando: boolean }) {
  const porEmprendedor = useMemo(() => sumaPor(ventas?.items || [], (v) => v.emprendedor || "", (v) => v.volumenCentavos), [ventas]);
  return (
    <Bloque titulo="Ventas: volumen de la organización" resp={ventas} cargando={cargando} vacio="Sin órdenes en el periodo."
      pie={ventas?.ok ? `Volumen total: ${formatoUSD(total(ventas.items, (v) => v.volumenCentavos))} · ${ventas.items?.length || 0} órdenes` : ""}>
      {porEmprendedor.length > 0 && (
        <li className="py-2 text-sm">
          <div className="text-xs text-[#64748B] mb-1">Por emprendedor (personales de cada uno)</div>
          {porEmprendedor.slice(0, 10).map((e) => (
            <div key={e.clave} className="flex justify-between gap-3"><span className="min-w-0 truncate">{e.clave}</span><span className="text-[#64748B] shrink-0">{formatoUSD(e.total)} · {e.n}</span></div>
          ))}
        </li>
      )}
      {(ventas?.items || []).slice(0, 25).map((v) => (
        <li key={v.ordenId} className="py-2 flex justify-between gap-3 text-sm">
          <span className="min-w-0 truncate">{(v.clienteId && nombrePorId.get(v.clienteId)) || v.clienteId || "Orden " + v.ordenId} <span className="text-[#94A3B8]">· {v.fechaOrden || ""}</span></span>
          <span className="text-[#64748B] shrink-0">{formatoUSD(v.volumenCentavos)}</span>
        </li>
      ))}
    </Bloque>
  );
}

function Bloque({ titulo, resp, cargando, vacio, pie, children }: {
  titulo: string; resp: RespHycite<unknown> | null; cargando: boolean; vacio: string; pie?: string; children: any;
}) {
  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#e8edf3]">
      <div className="flex justify-between items-baseline gap-2 mb-2">
        <div className="font-semibold text-[#111827]">{titulo}</div>
        {resp?.ok && <div className="text-xs text-[#64748B] shrink-0">{resp.fecha}{resp.actualizadoEn ? " · actualizado " + hora(resp.actualizadoEn) : ""}</div>}
      </div>
      {cargando && <div className="text-sm text-[#94A3B8]">Cargando…</div>}
      {!cargando && resp && !resp.ok && <div className="text-sm text-[#475569]">{MENSAJE_ESTADO[resp.estado]}</div>}
      {!cargando && resp?.ok && (resp.items?.length ? <ul className="divide-y divide-[#f1f5f9]">{children}</ul> : <div className="text-sm text-[#94A3B8]">{vacio}</div>)}
      {!cargando && resp?.ok && pie && <div className="mt-2 pt-2 border-t border-[#f1f5f9] text-sm font-semibold">{pie}</div>}
    </div>
  );
}
