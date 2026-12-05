# Historial de préstamos del cliente

Objetivo: que administrador, supervisor y cobrador vean todos los préstamos de un cliente (incluidos los renovados, pagados y anulados) y entren a la página de cada uno con su cronograma, pagos y estado de cuenta. Rama: `ray`. Estrategia de entrega: commits a cargo del usuario; los cambios quedan sin stage. Ejecutores de pruebas: Vitest con `pnpm test:ci --include <archivo>` y Playwright con `pnpm e2e`.

## Especificaciones

1. **S1 — Pedido.** "cuando ya se completo el prestamo y se renueva toda la data anterior se pierde entonces deberia existir un apartado que diga cronogramas de prestamos o historial de prestamos no ???? pero al darle click deberia mandarm a la pagina de ese prestamo no ? ya que ese prestamo podria tener varias cuotas no ??". Alcance elegido: "Implementarlo para administrador y cobrador (cobrador en solo lectura) — recomendado".
2. **S2 — Los datos no se pierden; falta mostrarlos.** No se cambia la base de datos, las RPC ni las reglas de acceso (L2). La lista sale de `loans` filtrado por `customer_id`, con sus pagos, protegida por la RLS que ya existe (`loans_select`, `payments_select`).
3. **S3 — Sección "Historial de préstamos".**
   - Una fila por préstamo del cliente, del más reciente al más antiguo (igual orden que `findLatestLoanId`: `created_at` descendente).
   - Cada fila muestra: número de préstamo (el más antiguo es el 1), fecha del préstamo, monto prestado, total, cuotas y frecuencia, pagado, saldo y estado.
   - El préstamo que se está viendo se marca "Viendo" y no es enlace; sus montos se toman en vivo de la página (no quedan desactualizados tras registrar un pago).
   - Los demás son enlaces a la página de ese préstamo.
4. **S4 — Saldo según el estado.**
   - Activo: "Saldo pendiente".
   - Pagado: S/ 0.00.
   - Renovado con saldo mayor a cero: "Trasladado a la renovación", porque `renew_loan` suma ese saldo al capital del préstamo nuevo; mostrarlo como deuda la duplicaría.
   - Renovado sin saldo: S/ 0.00.
   - Anulado: sin saldo ("—").
5. **S5 — Administrador y supervisor.** La sección va en `/admin/prestamos/:loanId`, después del historial de pagos. Los enlaces llevan a `/admin/prestamos/:id`, la página que ya existe.
6. **S6 — Cobrador en solo lectura.**
   - La sección va en la ficha del cliente, después del historial de pagos.
   - El préstamo más reciente enlaza a la ficha normal (`/cobrador/cliente/:id`); los anteriores, a la ruta nueva `/cobrador/cliente/:id/prestamo/:loanId`.
   - La ruta nueva reutiliza la misma ficha en modo solo lectura: muestra resumen, cronograma, pagos y estado de cuenta, con un aviso y un enlace "Ver préstamo actual".
   - En ese modo no se puede registrar pagos, renovar, crear préstamos ni enviar solicitudes de corrección (de préstamo o de pago).
   - Si el préstamo no pertenece a ese cliente, o el cobrador no tiene acceso, se informa "No se encontró ese préstamo para este cliente." y no se ofrece crear préstamo.
   - Al pasar de un préstamo a otro se reinician los filtros y la paginación.
7. **S7 — Rendimiento.** Sin cambios en el bundle inicial: el código nuevo vive en los chunks diferidos de cada pantalla. La consulta trae solo columnas de resumen y montos de pagos (en DEV, máximo 2 préstamos y 12 pagos por préstamo).
8. **S8 — Verificación.**
   - Tests unitarios de la descripción de cada fila (saldo por estado, numeración, valores en vivo), del adaptador, del store y del modo solo lectura del cobrador.
   - e2e del administrador: dos préstamos, enlace al anterior y navegación.
   - `pnpm build` y `pnpm test:ci`.
   - Manual de usuario actualizado.

## Diseño técnico

| Archivo | Cambio |
| --- | --- |
| `src/app/core/models/loan.model.ts` | Nuevo `ClientLoanSummary`. |
| `src/app/core/repositories/loan.repository.ts` | Nuevo `listClientLoans(clientId, abortSignal?)`. |
| `src/app/core/adapters/supabase-loan.repository.ts` | Consulta `loans` con `payments(amount, status)` por `customer_id`, orden `created_at` descendente. |
| `src/app/core/calculations/client-loan-history.ts` (nuevo) | Funciones puras: filas con número, saldo según estado y valores en vivo del préstamo abierto. |
| `src/app/modules/loan-history/client-loan-history.store.ts` (nuevo) | `resource()` cuya consulta (`clientId`, préstamo abierto) la entrega la página con `track()`; se recarga al cambiar de préstamo o de cliente. |
| `src/app/shared/ui/client-loan-history/client-loan-history.ts` (nuevo) | Componente de presentación con la lista y los enlaces. |
| `src/app/modules/admin/loans/loan-detail/*` | Sección en la página del préstamo. |
| `src/app/modules/collector/client-detail/*` | Input `loanId`, modo solo lectura y sección. |
| `src/app/modules/collector/collector.routes.ts` | Ruta `cliente/:id/prestamo/:loanId`. |
| `docs/entrega/02_MANUAL_DE_USUARIO.md` | Procedimiento GEN-05 y versión 0.6. |
| `e2e/loans/loan-history.spec.ts` (nuevo) | Recorrido del administrador con respuestas de Supabase simuladas. |

## Tareas

- [x] **T1** — S2-S4: modelo, repositorio, adaptador y funciones puras, con tests escritos antes. Ruta: en línea. Evidencia: L3.
- [x] **T2** — S3, S7: store y componente compartido. Ruta: en línea. Evidencia: L3, L5.
- [x] **T3** — S5: integración en el detalle del préstamo del administrador. Ruta: en línea. Evidencia: L4.
- [x] **T4** — S6: ruta y modo solo lectura del cobrador, con test. Ruta: en línea. Evidencia: L3.
- [x] **T5** — S8: e2e, manual y verificación final. Ruta: en línea. Evidencia: L4, L5. Pendiente fuera del alcance automático: prueba manual del cobrador en el navegador con datos reales de DEV.

Riesgo: ninguno de los ítems de alto riesgo. No toca datos guardados, RPC ni permisos; el modo solo lectura solo oculta acciones que el servidor ya rechaza para préstamos que no están activos.

## Bitácora

- **L1 — 2026-12-04 (usuario):** "bien aqui por ejemplo existe cronograma de pagos , historial de pagos, pero cuando ya se completo el prestamo y se renueva toda la data anterior se pierde entonces deberia existir un apartado que diga cronogramas de prestamos o historial de prestamos no ???? pero al darle click deberia mandarm a la pagina de ese prestamo no ? ya que ese prestamo podria tener varias cuotas no ??". Luego eligió: "Implementarlo para administrador y cobrador (cobrador en solo lectura) — recomendado".
- **L2 — 2026-12-04 (evidencia, DEV en solo lectura por MCP y código):**
  - Los datos no se pierden: hay 42 préstamos renovados, todos con `previous_loan_id` en el préstamo nuevo, y conservan 937 cuotas y 198 pagos. Máximo 2 préstamos por cliente (201 clientes con 1, 42 con 2).
  - `renew_loan` (`20261024220000_loan_renewal.sql`) marca el anterior como `renewed`, guarda `closed_at` y `close_reason = 'renewed'`, y lleva su saldo pendiente al capital del nuevo. En DEV los 42 se renovaron sin saldo pendiente, pero la regla lo permite.
  - RLS: `loans_select` usa `can_access_customer(customer_id)`; `installments_select` y `payments_select`, `can_access_loan(loan_id)`. El cobrador ya puede leer todos los préstamos de sus clientes.
  - Hoy el administrador solo llega a un préstamo anterior desde la lista filtrando "Renovado"; el cobrador no tiene forma (`findLoanId` resuelve solo el más reciente).
- **L3 — 2026-12-04 (evidencia, T1, T2, T4):**
  - RED observado primero: no existían `ClientLoanSummary`, `listClientLoans`, `client-loan-history.ts`, `ClientLoanHistoryStore`, ni `readOnly`, `canRequestPaymentVoid` y `pastLoanNotFound` en la ficha del cobrador.
  - GREEN: 38 tests en los 5 archivos afectados. Cubren el saldo por estado (incluido "Trasladado a la renovación"), la numeración, los valores en vivo del préstamo abierto, la suma solo de pagos registrados en el adaptador, el error traducido, la recarga del store al abrir otro préstamo y el modo solo lectura del cobrador (sin renovar, crear préstamo ni pedir anulaciones; préstamo ajeno informado; filtros reiniciados al cambiar de préstamo).
  - Los tests existentes de ambas pantallas no cambiaron sus aserciones; solo recibieron el proveedor de `LOAN_REPOSITORY` que necesita el store nuevo.
- **L4 — 2026-12-04 (evidencia, T3, T5):**
  - `e2e/loans/loan-history.spec.ts`, 1/1 a 360 px: lista de dos préstamos, el abierto marcado "Viendo", enlace al renovado, navegación a `/admin/prestamos/<renovado>` con su cronograma pagado y "4 de 4 pagos", y la marca "Viendo" que pasa al préstamo abierto. Sin errores de consola ni de página. La primera ejecución falló por un localizador ambiguo del propio test; se corrigió el test, no el código.
  - `e2e/loans/loan-statement.spec.ts` sigue en verde (2/2).
  - Manual: GEN-05, versión 0.6, captura 27 y casilla de la lista de verificación.
- **L5 — 2026-12-04 (verificación y rendimiento):**
  - `pnpm test:ci`: 50 archivos y 412 tests.
  - `pnpm build`: OK, con las advertencias de presupuesto que ya existían.
  - Ningún chunk inicial contiene el código nuevo: componente, store y funciones viven en un chunk diferido de 21,1 kB compartido por las dos pantallas.
  - El CSS global creció unos 1 kB sin comprimir por las clases nuevas de Tailwind.
  - `main` y los chunks iniciales de JS cambiaron por otra sesión que edita autenticación y control de acceso en paralelo (`auth.service.ts`, `access-control.service.ts`, `supabase-auth.repository.ts`), archivos que este cambio no toca.
  - Riesgo: ninguno de los ítems de alto riesgo. Sin migraciones ni cambios de permisos; el modo solo lectura solo oculta acciones.
