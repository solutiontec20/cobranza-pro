# Migración de datos de DEV a PROD

Objetivo: mover todos los registros de negocio de DEV a PROD conservando identidades e historial de auditoría, con la integridad comprobada antes de confirmar nada. Rama: `ray`. Estrategia de entrega: commits a cargo del usuario; todos los cambios quedan sin stage. Ejecutores de pruebas: `deno test` para la lógica pura de planificación; el usuario ejecuta el ensayo y el corte (L11).

## Especificaciones

Fuente de S2-S7: la estrategia que el usuario aprobó el 2026-12-03 (L3).

1. **S1 — Migrar todos los datos de DEV.** "queremos migrarar hacia prod". Todo registro de DEV es real: "Todo es real: no hubo registros de prueba". No se filtra nada.
2. **S2 — Mismas identidades, credenciales nuevas.** Cada fila copiada conserva su UUID. Los 4 usuarios de Auth se recrean en el destino con el mismo UUID y el mismo correo que en DEV, y con un PIN temporal nuevo generado por `generateTemporaryPin`. Sus perfiles reciben el estado de un reseteo de PIN de administrador (`must_change_pin = true`, `credentials_invalid_before = now`, bloqueo limpio). Los hashes de PIN de DEV nunca se leen ni se copian.
3. **S3 — Conjunto de copia.** Se copian tal cual: `public.profiles`, `customers`, `loans`, `installments`, `payments`, `payment_allocations`, `cash_movements`, `cash_closures`, `cash_expenses`, `cash_allowance_requests`, `correction_requests`, `correction_request_reads`, `private.audit_log`, `private.access_control_audit_log`. `private.profile_access_roles` se remapea por `slug` del rol. La configuración sembrada por las migraciones (`private.access_roles`, `access_permissions`, `access_role_permissions`, `collector_access_schedule`) no se copia y debe ser idéntica en origen y destino. Cualquier tabla fuera de estas listas detiene la ejecución.
4. **S4 — Copia segura.** DEV se lee únicamente a través de una sola instantánea `REPEATABLE READ READ ONLY`. El destino se escribe en una sola transacción con `session_replication_role = replica`, para que los triggers y los chequeos de FK no vuelvan a correr sobre el historial. La ejecución se detiene si difieren el historial de migraciones o las definiciones de columnas, si el destino ya tiene filas en el conjunto de copia, o si origen y destino son el mismo proyecto.
5. **S5 — Prueba antes de confirmar.** Dentro de la misma transacción: ninguna fila huérfana en ninguna clave foránea de `public` y `private` (incluido `profiles` hacia `auth.users`), y cantidades exactas de filas y un digest md5 por tabla iguales a la instantánea de DEV. Cualquier fallo revierte todo. Por defecto es un simulacro que siempre revierte; solo `--commit` con `--confirm-target=<etiqueta>` persiste. Un `verify` de solo lectura repite los chequeos e imprime una conciliación por cobrador: clientes, préstamos activos, saldo pendiente, monto cobrado, clientes en lista negra.
6. **S6 — Orden del corte.** Ensayos en un destino descartable, un simulacro en PROD, el corte real después de las 20:00 con DEV congelado, la conciliación por cobrador para el cliente, y el borrado de DEV tras la aceptación. El usuario ejecuta cada paso con sus propias credenciales; el agente no ejecuta el script (L11).
7. **S7 — Límite de la entrega.** El agente nunca contacta PROD ni ejecuta el script. Los secretos viven solo en `supabase/data-migration/.env`, ignorado por git. No hay datos de clientes en el repositorio, en los logs ni en la memoria. Los cambios quedan sin commitear.

## Tareas

- [x] **T1** — S1-S7: este documento y su copia en Engram `odd/dev-to-prod-data-migration/tasks`. Ruta: en línea.
- [x] **T2** — S2-S5: módulo de planificación puro (etiquetas de proyecto, confirmación de commit, clasificación de tablas, diferencias de conjuntos, plan de usuarios, comparación de instantáneas) con tests unitarios escritos antes. Ruta: en línea. Archivos: `supabase/data-migration/plan.ts`, `plan_test.ts`. Evidencia: L7.
- [x] **T3** — S2-S5: capa de base de datos y CLI con `preflight`, `users`, `data` y `verify`. Ruta: en línea. Archivos: `supabase/data-migration/db.ts`, `migrate.ts`, `deno.json`, `deno.lock`, `.env.template`. Evidencia: L7, L8.
- [x] **T4** — S6: guía de ensayo, simulacro en PROD, corte, reversión y borrado de DEV. Ruta: en línea. Sección "Guía operativa" más abajo; referencia de comandos en `supabase/data-migration/README.md`.
- [ ] **T5** — S1-S6: ensayo y corte. Responsable: el usuario (L11). El runbook vuelve obligatorio el ensayo (L12). Docker no está instalado (L9), así que hace falta Docker Desktop o un proyecto descartable de Supabase.
- [x] **T6** — S1-S7: verificación independiente. Riesgo: ítems 1 (datos que no se pueden reconstruir), 2 (credenciales) y 5 (entorno de producción). Ruta: verificador delegado sobre el código antes de cualquier ensayo. Evidencia: L12, L13.

## Guía operativa (runbook)

Responsable: el usuario. Ejecutar todos los comandos desde la raíz del repositorio. `migrate` en los ejemplos equivale a `pnpm exec deno task --config supabase/data-migration/deno.json migrate`. `<prod-ref>` es el ref del proyecto PROD; `preflight` lo muestra como etiqueta del destino.

### 0. Configuración

1. `Copy-Item supabase/data-migration/.env.template supabase/data-migration/.env` y completar `SOURCE_DB_URL` (DEV), `TARGET_DB_URL`, `TARGET_API_URL` y `TARGET_SECRET_KEY` (los del destino). Usar cadenas del Session pooler (puerto 5432). Codificar en porcentaje los caracteres especiales de las contraseñas (`@` como `%40`, `,` como `%2C`, `#` como `%23`, `/` como `%2F`, `?` como `%3F`); ver L13. Nunca commitear `.env`.
2. Opcional: `pnpm exec deno task --config supabase/data-migration/deno.json test` (12 tests unitarios).

### 1. Precondiciones

- Mergear `dev` en `main`. El workflow de producción aplica las 46 migraciones y despliega las Edge Functions en PROD.
- PROD no tiene datos de negocio ni usuarios de Auth para estos DNI.
- Los backups de PROD se pueden restaurar (los backups diarios requieren el plan Pro).

### 2. Ensayo (obligatorio según S6)

Antes de tocar PROD, ejecutar la secuencia completa contra un destino descartable con las mismas 46 migraciones: `preflight`, `users --commit`, `data`, `data --commit` y `verify`, cada uno con `--confirm-target=<etiqueta del ensayo>`. Es la primera ejecución de lo que no se puede probar sin escribir (L9): usuarios de Auth con id fijo, la transacción en modo réplica, los inserts reales y la ruta de commit. Elegir un destino:

- El stack local (requiere Docker Desktop): `pnpm supabase start`, luego `pnpm supabase db reset --local --no-seed`. Usar `TARGET_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres`, `TARGET_API_URL=http://127.0.0.1:54321` y la secret key de `pnpm supabase status`. La etiqueta es `local`.
- Un proyecto descartable de Supabase: aplicar las migraciones con `pnpm supabase db push --db-url "<su URL del Session pooler>"`. La etiqueta es su ref de proyecto.

Después, resetear el stack local (`pnpm supabase db reset`) o borrar el proyecto descartable: ambos contienen datos reales de clientes. Saltear el ensayo cambia S6; registrar primero esa decisión en la Bitácora.

### 3. Preflight (solo lectura)

`migrate preflight` debe terminar con `Preflight OK.`. Si no, corregir lo que liste: diferencias de migraciones o columnas, datos ya presentes en el destino, conflictos de usuarios, diferencias de configuración.

### 4. Usuarios

1. `migrate users` lista quiénes se crearán y no escribe nada.
2. `migrate users --commit --confirm-target=<prod-ref>` los crea e imprime cada PIN temporal una sola vez. Entregar cada PIN en privado; no se guarda en ningún lado. `--hide-pins` se rechaza fuera del stack local.

### 5. Simulacro de datos

`migrate data` copia todo, ejecuta todos los chequeos y revierte. Debe terminar con `Dry run OK: 15 tables copied and verified, then rolled back.`. Repetirlo tantas veces como haga falta.

### 6. Corte, después de las 20:00

1. Pedir a los administradores que dejen de usar DEV (los cobradores no operan después de las 20:00).
2. Volver a ejecutar `migrate data`, con el estado final de DEV.
3. `migrate data --commit --confirm-target=<prod-ref>`. Resultado esperado: `Committed. Identity sequences aligned: private.audit_log.id.`
4. `migrate verify` de inmediato, antes de que alguien inicie sesión y antes de la medianoche en Lima: la lista negra depende de la fecha, así que una ejecución que cruce la medianoche puede reportar una diferencia falsa. Resultado esperado: `The target matches DEV.`. Compartir su conciliación por cobrador con el cliente.

### 7. Después del corte

- Todos entran a PROD con el PIN temporal y lo cambian. Retirar la URL de DEV.
- Cuando el cliente acepte la conciliación, borrar los datos de clientes de DEV (fuera de esta herramienta).

### Reversión (rollback)

- Los simulacros y los chequeos fallidos no dejan nada que deshacer.
- Después de `users --commit`: borrar esos usuarios de Auth desde el dashboard de PROD. Sin los perfiles copiados no pueden acceder a nada.
- Después de `data --commit`: restaurar el backup de PROD tomado antes del corte.

## Bitácora

- **L1 — 2026-12-03 (usuario):** "Ahora te puedes conectar a supabase al entorno dev no ? por MCP bien bueno necesito que puedas analizar esta app y lo que pasa esque los usuarios han estado haciendo pruebas en DEV pero esa data de dev y queremos migrarar hacia prod que estrategia me recomiendas hacer ??"
- **L2 — 2026-12-03 (usuario, respuesta del formulario):** "Todo es real: no hubo registros de prueba".
- **L3 — 2026-12-03 (usuario):** "a ver cual seria el script de migracion o que estrategia usamos ??usas gentle AI no ?? ya que usamos engram ODD". Tras presentar la estrategia, el usuario eligió "Sí, empezá con ODD (solo en local)".
- **L4 — 2026-12-03 (evidencia, DEV en solo lectura por MCP):** 46 migraciones hasta `20261203182856`; 4 Edge Functions activas; 4 perfiles activos (2 admin, 2 cobrador) con usuarios de Auth. Filas: 242 clientes, 277 préstamos (234 activos, 8 pagados, 35 renovados), 6.446 cuotas, 745 pagos (737 registrados, 8 anulados), 3.037 asignaciones, 1.032 movimientos de caja, 1 cierre, 1 gasto, 2 solicitudes de viático, 8 solicitudes de corrección, 1 lectura registrada, 334 filas de auditoría. Integridad: ningún cliente con dos préstamos activos, ningún saldo de cuota negativo, ningún préstamo, pago o asignación huérfano. Sin objetos de Storage, vistas materializadas, triggers propios en `auth.users` ni `pg_cron`; la única secuencia es `private.audit_log_id_seq`. 26 claves foráneas apuntan a `profiles`; solo `profiles` apunta a `auth.users`. Control de acceso y horario de cobradores en valores por defecto: 2 roles de sistema, 28 permisos, 52 permisos por rol, 07:00-20:00 America/Lima, sin filas de auditoría de control de acceso.
- **L5 — 2026-12-03 (decisión):** no se copian los hashes de PIN de DEV. Un PIN de 6 dígitos tiene 1.000.000 de combinaciones, así que su hash bcrypt se puede atacar sin conexión, y más personas y herramientas pueden leer DEV (el MCP puede leer `auth.users`). Esto reemplaza el plan del 2026-11-19 de remapear cada clave foránea de perfiles y la idea anterior de copiar hashes. El estado del perfil replica `admin_prepare_collector_pin_reset` en `20261112143117_temporize_pin_lockout.sql`.
- **L6 — 2026-12-03 (precondiciones):** el `origin/main` local (último commit 2026-11-19) tiene 34 de las 46 migraciones; las 12 que faltan incluyen control de acceso. Hay que mergear `dev` en `main`, lo que despliega esas migraciones en PROD, antes del corte. El agente no puede ver PROD por diseño. El MCP marca `private.audit_log` sin RLS como crítico; no es accesible: `anon` no tiene `USAGE` sobre `private`, `authenticated` no tiene privilegios sobre la tabla, y la Data API expone solo `public` y `graphql_public`. Activar RLS ahí es defensa en profundidad opcional y decisión del usuario.
- **L7 — 2026-12-03 (evidencia, T2-T4):** RED observado primero (`plan_test.ts` no cargaba el módulo inexistente), luego GREEN: 10/10 tests. `deno check --frozen` y `deno lint` limpios. Dependencias fijadas en un lock congelado: `postgres` 3.4.10, `@supabase/supabase-js` 2.117.2 (igual que la app), `@std/assert` 1.0.19. Guardas de la CLI verificadas sin conexión: origen que no es DEV, destino igual a DEV, `--commit` sin `--confirm-target`, `--commit` en un comando de solo lectura, comando desconocido. Lectura en solo lectura del esquema real de DEV por MCP: el ida y vuelta `json_agg` → `json_populate_recordset` es idéntico en las 14 tablas y en el remapeo por slug de `profile_access_roles`; el generador de chequeos de FK produjo 46 chequeos que se ejecutan todos con 0 huérfanos; la consulta de configuración devuelve 83 elementos (28 + 2 + 52 + 1); la consulta de conciliación por cobrador se ejecuta; el `EXPLAIN` de los INSERT generados (identidad con `OVERRIDING SYSTEM VALUE`, columna generada excluida, remapeo por slug) y del UPDATE de reseteo de perfil se planifica bien; la secuencia de identidad resuelve a `private.audit_log_id_seq`. La única columna generada es `cash_closures.difference_amount = delivered_amount - expected_amount`; se excluye del INSERT y la recalcula el destino.
- **L8 — 2026-12-03 (corrección encontrada en autorrevisión):** los digests ordenaban las filas por su texto con la collation por defecto de cada base, así que DEV y un destino con otra collation podían discrepar en datos idénticos. Ahora filas y conciliación se ordenan con `collate "C"` (orden por bytes, igual en todas partes).
- **L9 — 2026-12-03 (bloqueo de T5):** Docker no está instalado en esta máquina (`docker: command not found`), así que el stack local, el destino de ensayo aprobado, no puede correr. Sin un destino con escritura quedan sin probar: transacciones de postgres.js, `SET LOCAL session_replication_role = replica`, los inserts reales, `setval` y `createUser` de la Admin API con id fijo.
- **L10 — 2026-12-03 (observaciones):** DEV sigue en uso: `private.audit_log` pasó de 334 a 336 filas durante esta sesión, así que el congelamiento del corte es obligatorio. 134 de los 242 clientes están en lista negra; los préstamos empiezan el 2026-01-22 y el primer pago registrado es del 2026-11-11. Si hubo pagos anteriores que solo existen en papel, no están en el sistema. La migración copia los datos tal cual; el cliente debe validar esos saldos en la conciliación.
- **L11 — 2026-12-03 (usuario):** preguntó cómo ensayar sin Docker; el usuario respondió: "No ejecutes el script solo damelo con el detalle de ODD en el archjivo MD". El agente no ejecutó el script contra ninguna base (solo chequeos de guardas sin conexión, con URLs falsas que se detienen antes de conectar). El ensayo y el corte son responsabilidad del usuario; el runbook pasó a este documento y el README conserva la referencia de comandos.
- **L12 — 2026-12-03 (verificación independiente, T6):** el verificador calificó S1-S5 como cumplidos a partir del código (el runtime sigue sin probarse, L9) y reportó dos bloqueantes. **B1:** una cadena de conexión no parseable (un `#`, `/` o `?` sin codificar en la contraseña, o el `[POOLER-HOST]` de la plantilla) hacía que `new URL()` lanzara un mensaje con la cadena completa, contraseña incluida, que la CLI imprimía. Corregido: `databaseLabel` y `apiLabel` ahora informan solo el nombre de la variable; un test nuevo cubre cuatro cadenas así (RED observado: el mensaje contenía `FakePassword123`), y la reproducción completa de la CLI ya no imprime la contraseña. **B2:** el runbook hacía opcional el ensayo, lo que contradecía S6. Corregido: el paso 2 del runbook es ahora un ensayo obligatorio en el stack local o en un proyecto descartable. También se corrigieron advertencias: A1, `data` vuelve a comparar las definiciones de columnas de DEV dentro de la instantánea de copia; A2, `--hide-pins` con `--commit` se rechaza fuera del stack local (test nuevo, RED observado), porque esos PIN se perderían y, tras `data --commit`, los usuarios de Auth no se podrían borrar (`profiles.id` referencia `auth.users` con `on delete restrict`); A3, el runbook pide ejecutar `verify` antes de la medianoche en Lima. Después de las correcciones: 12/12 tests, `deno check` y `deno lint` limpios.
- **L13 — 2026-12-03 (reverificación, T6 cerrada):** B1 resuelto: 105 casos de parseo (34 caracteres especiales en tres formas de URL, más URLs de API inválidas) y 6 corridas completas de la CLI con URLs falsas y sin red nunca imprimieron ninguna parte de la contraseña. B2 resuelto: el ensayo es un paso obligatorio y ningún texto lo presenta como opcional. Advertencia nueva, no corregida porque un hallazgo nuevo no reabre la ronda de correcciones: una contraseña con un `@` sin codificar seguido más adelante por una `,` se parte en el último `@` con `new URL()`, pero en el primer `@` y luego por comas con postgres.js; así, un fallo de conexión podría mostrar fragmentos de la contraseña como nombres de host. Mitigación: codificar en porcentaje los caracteres especiales, como piden `.env.template` y el paso 0 del runbook.
