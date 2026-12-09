# Idempotencia de `register_payment`

Objetivo: que reintentar el mismo pago (doble toque, respuesta perdida, reintento de red) nunca cree un segundo pago, sin cambiar el comportamiento de un pago nuevo.
Rama: `ray` (el usuario hace sus propios commits; el agente no hace stage ni commit). Entrega: commits del usuario; al mergear a `main`, `deploy-production.yml` aplica la migración en PROD.
Pruebas: pgTAP (`supabase test db` sobre un stack local aislado en WSL), `pnpm test:ci`, `pnpm build`.

## Especificaciones

- **S1** — L1, punto 6: "**Doble toque en pagos:** `register_payment` no tiene clave de idempotencia. Encontré 29 pares de pagos iguales a menos de 20 segundos; como el monto es el de la cuota, parecen cuotas cargadas una por una y no errores, pero hoy nada lo impediría."
- **S2** — Diseño propuesto en L2 y aceptado en L1, textual:
  - "El front genera un `operation_id` (UUID) **al abrir el formulario**, no en cada clic, y lo manda como `p_operation_id`."
  - "Se guarda en `payments` con un índice único."
  - "Si llega repetido, la base devuelve el pago original en vez de crear otro. Si llega con otros datos, devuelve error."
  - "No hace falta una tabla nueva."

  Precisiones:
  - "otros datos" = otro préstamo, monto, medio de pago o usuario. Las observaciones no se comparan.
  - La repetición devuelve el id y el monto del pago original, con el saldo y el estado actuales del préstamo.
  - Tras un pago exitoso, la pantalla genera un id nuevo, para no tragarse un segundo pago intencional.
  - `p_operation_id` es opcional: sin él, todo funciona como hoy.
- **S3** — Concurrencia: dos llamadas simultáneas con el mismo id sobre el mismo préstamo crean un solo pago. El bloqueo del préstamo las ordena y el índice único es la garantía final.
- **S4** — Alcance: solo `register_payment` (L2: "Las de gastos y viáticos pueden esperar."). Pantallas: detalle de préstamo del admin (`modules/admin/loans/loan-detail`) y detalle de cliente del cobrador (`modules/collector/client-detail`).
- **S5** — Se conserva la línea `private.require_back_office_permission('payments.register')` como primera sentencia (AGENTS.md). La firma nueva se actualiza en `access_permissions_enforcement_test.sql`.

## Tareas

| ID | Specs | Ruta | Estado | Evidencia |
|---|---|---|---|---|
| T1 | S2, S3, S5 | en línea | hecho | RED: `payment_idempotency_test.sql` sin migración → "planned 14 tests but ran 0" (no existe la firma de 6 argumentos). GREEN: `migration up` + `payment_idempotency_test.sql`, `access_permissions_enforcement_test.sql` (firma nueva) y `financial_rpcs_test.sql` → 66/66. Diff de `pg_get_functiondef` viejo contra nuevo: solo el parámetro, el bloque de repetición y `operation_id` en el insert. Concurrencia real (S3) con dos sesiones `psql` y la misma clave sobre el mismo préstamo, la primera retiene el bloqueo 3 s: ambas devuelven el mismo `payment_id`, quedan 1 pago y 1 movimiento de caja. |
| T2 | S2, S4 | en línea | hecho | RED: specs del adaptador, `loan-detail` y `client-detail` del cobrador → errores TS2353/TS2339 (`operationId` no existe en `RegisterLoanPaymentInput`). GREEN: 6 specs, 66/66. Tipos agregados a mano en `database.types.ts` (`operation_id` en `payments`, `p_operation_id` en `register_payment`); regenerar con la CLI pisaba correcciones manuales previas (nulabilidad de `admin_list_clients_page`, `access_role_*`), por eso no se regeneró entero. Nota en `AGENTS.md`. |
| T3 | S1–S5 | verificador independiente (riesgo ítems 1 y 4: migración sobre `payments` y orden de concurrencia) | hecho | **S1–S5 pasan.**<br>• Repetición: con otras notas devuelve el mismo pago; con otro monto, medio, préstamo o usuario da error; los conteos de pagos, imputaciones y caja no cambian tras 5 rechazos; repetir el pago que liquidó el préstamo lo devuelve.<br>• Concurrencia con dos sesiones: mismo préstamo → un pago; otro préstamo → 23505; primera sesión revertida → la segunda crea el suyo.<br>• Línea de permisos primero, una sola sobrecarga.<br>**Aviso A7 corregido:** se revoca `service_role`, como en PROD (`{postgres=X/postgres,authenticated=X/postgres}`); re-verificado.<br>**Avisos A5 y A6 aceptados:** ver L5. |

## Bitácora

- **L1** (2026-12-08, usuario): pedido completo, textual, en `odd/tasks/customer-name-normalization.md` L1. Fragmento de esta feature: "6. **Doble toque en pagos:** `register_payment` no tiene clave de idempotencia. Encontré 29 pares de pagos iguales a menos de 20 segundos; como el monto es el de la cuota, parecen cuotas cargadas una por una y no errores, pero hoy nada lo impediría." y "crea el ODD correspondiente pero si es necesario crea en 2 archivos que vaya deacuerdo al cambio por ejempo normalizacion de nombres no vas a meter con idempotencia o evitar el tema de coincidencias que encontramos"
- **L2** (2026-12-08): análisis de solo lectura en PROD.
  - Ninguna RPC acepta clave de idempotencia.
  - Ya protegidas por índice único o por revisar el estado con `FOR UPDATE`:
    - cierre, apertura y viático;
    - préstamo activo único y renovación única;
    - anulaciones y resoluciones.
  - No protegidas: `register_payment` (alto), `request_cash_expense` y `register_cash_allowance` (medio).
  - Pagos con mismo préstamo, monto y autor: 0 pares a 3 s o menos, 24 entre 3 y 10 s, y 16 entre 10 y 60 s (de 947).
  - Agregar un parámetro crea una sobrecarga en Postgres: hay que hacer DROP y CREATE de la función.
- **L3** (2026-12-08): diseño de la clave en el front.
  - La clave nace en cada pantalla al abrir el diálogo de pago y se renueva tras un pago exitoso.
  - Un reintento dentro del mismo diálogo reusa la clave.
  - Si la respuesta se perdió pero el pago se guardó, el reintento con los mismos datos devuelve el original. Con otros datos, da error en vez de duplicar.
  - `crypto.randomUUID` solo existe en contextos seguros. Se usa un generador con respaldo en `crypto.getRandomValues`, para que el servidor de desarrollo abierto por IP de la red local no rompa el registro de pagos.
- **L4** (2026-12-08): verificación conjunta con las otras dos features.
  - pgTAP 35/801: `schema_test.sql` tenía la firma de 5 argumentos y pasa a 6.
  - `pnpm test:ci` 548/548 y `pnpm build` OK; el mensaje nuevo queda en un chunk lazy.
- **L5** (2026-12-08): avisos aceptados en la verificación independiente.
  - A5: repetir una operación cuyo pago se anuló después devuelve ese pago (estado `voided`). La pantalla recarga el préstamo y muestra la anulación.
  - A6: la repetición responde antes del control de cartera; requiere el mismo usuario que creó el pago. Riesgo bajo.
