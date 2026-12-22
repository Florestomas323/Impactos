// 31,361 registros INVENTADOS con las formas raras que trae la base vieja.
const pick = (a, i) => a[i % a.length];
const reg = (i) => ({
  id: `mfx${i.toString(36)}-${i}`, nombre: `Persona Ñ ${i}`, telefono: `254555${String(i).padStart(5, "0")}`, ciudad: pick(["Temple", "Austin", "Waco"], i), cp: "76501",
  estado: pick(["sin_estado", "naranja", "buzon", "verde"], i), eliminado: i % 97 === 0, asignado_a: i % 3 ? "" : "Agente Prueba",
  notas: i % 50 === 0 ? `nota en texto ${i}` : [{ texto: `nota ${i}`, fecha: "2026-01-02" }],
  historial: i % 70 === 0 ? { x: { tipo: "llamada", fecha: "2026-01-03" } } : [{ id: "h" + i, tipo: "llamada", fecha: "2026-01-03" }],
  ...(i % 2 ? { creado: "2025-12-01T00:00:00.000Z" } : {}),
});
const lote = (n, desde) => Array.from({ length: n }, (_, k) => reg(desde + k));
export function estadoInventado() {
  const distribucion = lote(2000, 40000);
  return {
    prospectos: lote(21601, 0), agregados: lote(6500, 30000), distribucion,
    referidos: Array.from({ length: 760 }, (_, i) => ({ id: "ref" + i, anfitrion: "Anfitrión " + i, referidos: [{ nombre: "Ref " + i, telefono: "2545559000", notas: i % 2 ? "texto" : [] }] })),
    reclutamiento: lote(100, 50000),
    cobranza: { cfg: { diasGracia: 5 }, clientesData: Object.fromEntries(distribucion.slice(0, 400).map((d, i) => [d.id, { saldo: 100 + i, historial: [{ tipo: "pago", monto: 20 }] }])) },
    appts: Array.from({ length: 900 }, (_, i) => ({ id: "ap" + i, tipo: "cita", nombre: "Persona " + i, fecha: "2026-11-01T10:00" })),
    callLog: { "2026-12-01": { Prueba: 12 } }, cumpleanos: [{ id: "c1", nombre: "Cumple" }], notificaciones: [{ id: "n1", titulo: "Aviso" }],
    cuentasCustom: [
      { email: "Jefe@Prueba.test", nombre: "Jefe", rol: "Distribuidor" }, { email: "socia@prueba.test", nombre: "Socia", rol: "Distribuidor" },
      { email: "sup@prueba.test", nombre: "Sup", rol: "Supervisora telemarketing" }, { email: "tm@prueba.test", nombre: "TM", rol: "Telemarketing" }, { email: "cob@prueba.test", nombre: "Cob", rol: "Cobranza" },
    ],
  };
}
