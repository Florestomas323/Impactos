# Carga por secciones (modo clásico)

**Problema:** al abrir se escuchaba la base completa. En WebKit con perfil de iPhone y 24,286 registros inventados, la app pasaba de 1,100 MB y Safari la cerraba.

**Ahora**
- Al abrir se escuchan solo las secciones livianas (Agregados, Referidos, Distribución, Cobranza, Agenda, Reclutamiento y configuración).
- **Prospección** se lee por partes al entrar a Prospección, Llamadas, Rutas, Control de actividad o Estadísticas, y antes de altas, importaciones, respaldos y herramientas de limpieza (para no duplicar ni trabajar con datos incompletos). `docsSocios` se carga al entrar a Reclutamiento.
- El Inicio usa `crm_telemarketing/resumen_prospectos`: conteos y los registros con actividad. Lo escribe la propia app; si falta, se calcula solo. Se puede borrar: se vuelve a crear.

**Reglas que no se deben romper**
1. Una sección diferida solo se guarda si `state._listas[seccion]` es verdadero, y esa marca se pone en el mismo cambio de estado que trae los datos.
2. Prospección no tiene escucha permanente. Cada escritura comprueba en una transacción que la nube siga igual; si cambió, fusiona (tres vías) y vuelve a guardar.
3. El resumen avisa a los demás aparatos qué parte cambió.

**Pruebas:** `tests/cargaPorSecciones.test.ts` y el workflow «iPhone — memoria y carga por secciones».
