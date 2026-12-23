// Base INVENTADA con los tamaños reales de hoy (24,286 registros).
const ciudades = ["Temple", "Austin", "Waco", "Round Rock", "Killeen"];
export const reg = (i, x = {}) => ({
  id: `mfx${i.toString(36)}-${i}-a`, nombre: `Persona Inventada ${i}`, telefono: `254${String(5550000 + i)}`, telefono2: "", direccion: `${100 + i} Calle Ejemplo Apt ${i % 90}`,
  ciudad: ciudades[i % 5], cp: "76501", cuenta: "", producto: "", fuente: "Importado", observaciones: "Lista importada de prueba", detalles: "", otrosDetalles: "", estado: "sin_estado", ultimaNota: "", notas: [], historial: [],
  proximo_seguimiento: "", asignado_a: "", creado: "2026-12-20T15:00:00.000Z", actualizado: "", eliminado: false, venta: false, resultado: "", fecha_cumple: "", ...x,
});
const hoy = () => new Date().toISOString();
const lote = (n, d, f = () => ({})) => Array.from({ length: n }, (_, i) => reg(d + i, f(i)));
const conHist = (i) => ({ estado: "naranja", notas: [{ texto: "nota " + i, fecha: "2026-12-01", agente: "Tomas" }], historial: [{ id: "h" + i, tipo: "llamada", fecha: i < 7 ? hoy() : "2026-12-01T16:00:00.000Z", agente: "Tomas", resultado: "no_contesto" }] });
export function estado() {
  const distribucion = lote(212, 40000, (i) => ({ cuenta: "C" + i, ...(i % 3 ? {} : conHist(i)) }));
  return {
    prospectos: lote(21601, 0, (i) => (i < 300 ? conHist(i) : {})), agregados: lote(2235, 30000, (i) => (i % 4 ? {} : { ...conHist(i + 100), estado: "rojo" })), distribucion,
    referidos: Array.from({ length: 13 }, (_, i) => ({ id: "ref" + i, anfitrion: "Anfitrión " + i, referidos: [{ nombre: "Ref " + i, telefono: "2545559000", notas: [], historial: [] }] })),
    reclutamiento: [], docsSocios: {}, cobranza: { cfg: { diasGracia: 5 }, clientesData: Object.fromEntries(distribucion.slice(0, 211).map((d, i) => [d.id, { saldo: 100 + i, _t: 1 }])) },
    appts: Array.from({ length: 50 }, (_, i) => ({ id: "ap" + i, tipo: "cita", nombre: "Persona " + i, telefono: "2545550000", fecha: "2026-11-01T10:00" })),
    callLog: {}, cumpleanos: [], incentivos: [], rutas: [], notificaciones: [], cofreAperturas: [], respaldos: [], cumpleMsgTpl: "x",
    cuentasCustom: [{ email: "florestomas323@gmail.com", nombre: "Tomas", rol: "Distribuidor" }, { email: "tm@prueba.test", nombre: "TM", rol: "Telemarketing" }],
  };
}
