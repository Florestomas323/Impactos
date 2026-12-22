# Migración al sistema nuevo — guía técnica

Estado: **preparada en la rama `preparacion-migracion`. No se ha corrido en producción.**

## Qué se corrigió en el migrador
| Antes | Ahora |
|---|---|
| Avance en un documento con una clave por registro: 62,722 entradas de índice con 31,361 registros (Firestore admite 40,000) | Una marca pequeña por lote en `workspaces/{app}/_migration/v1/lotes`, guardada en el mismo batch que sus registros |
| Una lectura por registro | `getAll` por lotes de 300 |
| Un documento demasiado grande fallaba a mitad de la corrida | Se revisan tamaños, índices e ids antes de escribir; si algo no cabe, no se escribe nada |
| Terminaba sin releer | Relee todo y lo compara con el plan. Solo entonces crea invitaciones y el Súper Admin |
| `--run` al final del comando corría la simulación | Se reconoce en cualquier posición |
| Sin `--super`, el dueño quedaba como distribuidor | `--run` exige `--super` y `--confirmo <proyecto>` |
| Dos citas con el mismo id rompían el lote | Queda la primera y se avisa |

Sigue igual: solo copia, nunca sobrescribe y nunca toca `crm_telemarketing`.

## Pruebas
- `npx tsx tests/migrador.test.ts`: en memoria, con los límites de Firestore, cortes y reintentos.
- Workflow **Migración — ensayo en emulador**: corre `scripts/migrate.mjs` contra el emulador oficial con 31,361 registros inventados, lo mata a la mitad y lo repite. Después corre las pruebas de `firestore.rules`. No usa credenciales.
- El emulador no garantiza los mismos límites, tiempos ni cuotas que Firestore real. El límite de índices se comprueba en la prueba en memoria.

## Comandos
```
npx esbuild src/services/migration.ts --bundle --platform=node --format=esm --outfile=dist-migration/migration.js
node scripts/migrate.mjs --app impactos --dry --super <correo>                              # solo lee
node scripts/migrate.mjs --app impactos --run --super <correo> --confirmo <id-del-proyecto>  # solo en la ventana
```
**El repo es público.** La simulación con datos reales (**Migración — simulación**) no imprime nada: sube el reporte y la lista del equipo cifrados con `scripts/simulacion-publica.pem`. Para leerlos hace falta la clave privada, que no está en el repo; si se pierde, se genera otro par y se cambia ese archivo.

## Falta antes de la ventana
- Simulación con los datos reales, lista del equipo y facturación de Firebase.
- Respaldo de Firestore y copia de las reglas publicadas hoy.
- Prueba en iPhone con 31 mil registros en el proyecto de prueba.
- Un workflow manual para la corrida real (no existe todavía, a propósito).
- En Vercel producción, el día de la ventana: `VITE_ACCESS_V2=1`, `ACCESS_V2_API=1` y `FIREBASE_SERVICE_ACCOUNT`.
