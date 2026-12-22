// ═══ COPIA LOCAL SIN PRISA ═════════════════════════════════════════════════
// Guardar la copia del teléfono serializa la base completa. ANTES se hacía en cada aviso
// de la nube y otra vez en cada guardado, varias seguidas al abrir. AHORA se espera a que
// haya calma y se guarda una sola vez, con lo último. Si la app pasa a segundo plano, se
// guarda en ese momento.
export function crearCacheLocal(guardar: (estado: any) => void, calma = 2000, maximo = 15000) {
  let pendiente: any = null, reloj: any = null, desde = 0;
  const ya = () => { clearTimeout(reloj); reloj = null; if (pendiente === null) return; const e = pendiente; pendiente = null; guardar(e); };
  return {
    programar(estado: any) {
      const t = Date.now();
      if (pendiente === null) desde = t;
      pendiente = estado;
      clearTimeout(reloj);
      reloj = setTimeout(ya, Math.max(0, Math.min(calma, desde + maximo - t)));
    },
    ya,
  };
}
