// ═══ LISTAS POR PARTES ═════════════════════════════════════════════════════
// Dibuja las filas de 100 en 100 mientras la persona baja. Búsqueda, filtros y conteos
// se calculan ANTES, sobre la lista completa: aquí solo se decide cuántas se dibujan.
// Al llegar a 1,000 filas deja de cargar sola y espera un toque, para no llenar el teléfono.
import { ReactNode, useEffect, useRef, useState } from "react";

export const PAGINA = 100;
export const TOPE_AUTOMATICO = 1000;

// `reinicio`: texto con los filtros activos; si cambia, se vuelve a la primera parte.
export function usePorPartes(total: number, reinicio = "", pagina = PAGINA) {
  const [estado, setEstado] = useState({ reinicio, n: pagina });
  const n = estado.reinicio === reinicio ? estado.n : pagina;
  const mas = () => setEstado((e) => ({ reinicio, n: (e.reinicio === reinicio ? e.n : pagina) + pagina }));
  return { visibles: Math.min(n, total), total, pagina, mas };
}
export type Partes = ReturnType<typeof usePorPartes>;

export function MasFilas({ partes }: { partes: Partes }) {
  const { visibles, total, pagina } = partes;
  const marca = useRef<HTMLDivElement>(null);
  const mas = useRef(partes.mas); mas.current = partes.mas;
  const faltan = total - visibles;
  const automatico = faltan > 0 && visibles < TOPE_AUTOMATICO;
  useEffect(() => {
    if (!automatico || !marca.current || typeof IntersectionObserver === "undefined") return;
    const o = new IntersectionObserver((v) => { if (v.some((x) => x.isIntersecting)) mas.current(); }, { rootMargin: "600px 0px" });
    o.observe(marca.current);
    return () => o.disconnect();
  }, [automatico, visibles]);
  if (total <= pagina) return null;
  const f = (x: number) => x.toLocaleString("en-US");
  return (
    <div ref={marca} className="flex flex-col items-center gap-2 py-3" data-mas-filas>
      <div className="text-xs text-slate-500">Mostrando <b>{f(visibles)}</b> de <b>{f(total)}</b></div>
      {faltan > 0 && (
        <button type="button" onClick={partes.mas} className="px-5 py-2.5 rounded-xl text-sm font-bold bg-white border border-slate-200 text-slate-700">
          Mostrar {f(Math.min(pagina, faltan))} más
        </button>
      )}
    </div>
  );
}

export function ListaPorPartes<T>({ items, fila, reinicio, pagina, className = "space-y-3" }: {
  items: T[]; fila: (x: T, i: number) => ReactNode; reinicio?: string; pagina?: number; className?: string;
}) {
  const partes = usePorPartes(items.length, reinicio, pagina);
  return <><div className={className}>{items.slice(0, partes.visibles).map(fila)}</div><MasFilas partes={partes} /></>;
}
