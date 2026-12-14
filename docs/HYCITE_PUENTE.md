# Puente Hy-Cite: Fase 1, solo mock

Rama: `feature/impactos-puente-mock`. Este cambio no despliega nada en producción, no toca el portal real de Hy-Cite y no se fusiona sin la aprobación de Tomas.

## Contrato con el puente (Railway)

| Ruta | Estado | Método y autenticación | Respuesta 200 |
|---|---|---|---|
| `/health` | **CONFIRMADO** con un GET el 2026-12-14 | GET, sin autenticación | `{"ok":true,"servicio":"impactos-puente-hycite","fase":1,"mock":true,"portalReal":false}` |
| `/v1/tenants/{tenantId}/cumpleanos?fecha=YYYY-MM-DD` | **PROPUESTO**: hay que crearlo en el puente | GET con `Authorization: Bearer <token de servicio>` | Ver más abajo |
| `/v1/tenants/{tenantId}/pagos-diarios?fecha=YYYY-MM-DD` | **PROPUESTO**: hay que crearlo en el puente | GET con `Authorization: Bearer <token de servicio>` | Ver más abajo |

En la verificación en vivo, `/`, `/salud`, `/cumpleanos/hoy` y `/pagos-diarios/hoy` devolvieron 404 sin autenticación. Ninguna ruta de datos está confirmada.

Todas las respuestas de datos usan este sobre:
`{ ok:true, mock:true, portalReal:false, tenantId, fecha:"YYYY-MM-DD", zonaHoraria:"America/Chicago", generadoEn, items:[...] }`

Cada tipo de dato tiene estos campos:
- **Cumpleaños:** `{ clienteId, nombre, diaMes:"MM-DD" }`. En un año no bisiesto, un cumpleaños del 29 de febrero se acepta en la fecha 28 de febrero (propuesta).
- **Pagos:** `{ pagoId, clienteId, nombre, montoCentavos:int, moneda:"USD", fecha, estado:"recibido"|"pendiente"|"rechazado" }`.

Los errores que se proponen para el puente son 400 (fecha mal formada), 401 (token de servicio inválido), 403 (tenant no permitido para ese token), 404, 429 y 5xx. Todos devuelven `{ ok:false, error:{ codigo, mensaje } }`.

Si una respuesta no cumple este contrato, el proxy la trata como `puente_no_disponible`. Ejemplos: otro tenant, otra fecha, otra zona horaria, campos inválidos o `mock`/`portalReal` incorrectos.

## Proxy de ImpactOS (Vercel): `/api/hycite/{health|cumpleanos|pagos-diarios}`

- Solo acepta GET. No es un proxy genérico: hay un archivo por ruta permitida.
- **Autenticación:** usa el ID token de Firebase. Luego exige que `users/{uid}` tenga `status:"active"` y un rol permitido; en la Fase 1, solo `super_admin` y `distribuidor`.
- **Tenant:** se toma de `users/{uid}.appId` y nunca del request.
- **Fecha de hoy:** se calcula en America/Chicago en el servidor.
- **Respuestas posibles (`estado`):**
  - `ok` (200)
  - `integracion_no_activada` (503)
  - `puente_no_configurado` (503)
  - `puente_no_disponible` (502, o 504 si fue timeout)
  - `puente_bloqueado` (503)
  - `sin_sesion` (401)
  - `sin_permiso` (403)
  - `metodo_no_permitido` (405)

## Puntos de integración (no incluidos en este parche)

1. `src/App.tsx`: una línea junto a `tab==="usuarios"`:
   `{ACCESS_V2 && HYCITE_UI && v2User && tab==="hycite" && canTab("hycite") && <HyciteSection getIdToken={async()=>{ const a=await getAuth(); return a.currentUser.getIdToken(); }} />}`
   Esta línea necesita sus imports: `HyciteSection` desde `./modules/hycite/HyciteSection` y `HYCITE_UI` desde `./config/flags`.
2. `src/components/NavV2.tsx`: agregar `"hycite"` al grupo `gestion`, visible solo si `HYCITE_UI`.
3. `src/auth/permissions.ts`: no se toca. Sin una entrada en `TAB_PERMISSIONS`, la pestaña solo la ve el Súper Admin. Abrirla al distribuidor requiere una decisión aparte.

## Variables

| Variable | Dónde vive | Valor por defecto |
|---|---|---|
| `IMPACTOS_PUENTE_HABILITADO` | Servidor | `false` |
| `IMPACTOS_PUENTE_URL` | Servidor | Vacío |
| `IMPACTOS_PUENTE_TOKEN` | Servidor | Vacío |
| `IMPACTOS_PUENTE_TIMEOUT_MS` | Servidor | 4000 (rango 100–8000) |
| `VITE_HYCITE_UI=1` | Cliente, no es secreta | Solo en el proyecto de prueba; requiere `VITE_ACCESS_V2=1` |

## Pruebas

`node --test tests/puenteCore.test.mjs tests/hyciteSinSecretos.test.mjs`

## Rollback

1. Poner `IMPACTOS_PUENTE_HABILITADO` en un valor distinto de `true` en Vercel y redeployar, o
2. Quitar `VITE_HYCITE_UI`, o
3. Revertir el PR.

Todo el cambio es aditivo, salvo una línea nueva en `flags.ts` y en `.gitignore`.
