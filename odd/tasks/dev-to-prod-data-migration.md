# Migración de datos de DEV a PROD

Objetivo: mover todos los registros de negocio de DEV a PROD conservando identidades e historial de auditoría, con la integridad comprobada antes de confirmar nada. Rama: `ray`. Estrategia de entrega: commits a cargo del usuario; todos los cambios quedan sin stage. Ejecutores de pruebas: `deno test` para la lógica pura de planificación; el usuario ejecuta el ensayo y el corte (L11).

## Especificaciones

Fuente de S2-S7: la estrategia que el usuario aprobó el 2026-12-03 (L3).

1. **S1 — Migrar todos los datos de DEV.** "queremos migrarar hacia prod". Todo registro de DEV es real: "Todo es real: no hubo registros de prueba". No se filtra nada.
2. **S2 — Mismas identidades, credenciales nuevas.** Cada fila copiada conserva su UUID. Los 4 usuarios de Auth se recrean en el destino con el mismo UUID y el mismo correo que en DEV, y con un PIN temporal nuevo generado por `generateTemporaryPin`. Sus perfiles reciben el estado de un reseteo de PIN de administrador (`must_change_pin = true`, `credentials_invalid_before = now`, bloqueo limpio). Los hashes de PIN de DEV nunca se leen ni se copian.
3. **S3 — Conjunto de copia.** Se copian tal cual: `public.profiles`, `customers`, `loans`, `installments`, `payments`, `payment_allocations`, `cash_movements`, `cash_closures`, `cash_expenses`, `cash_allowance_requests`, `correction_requests`, `correction_request_reads`, `private.audit_log`, `private.access_control_audit_log`. `private.profile_access_roles` se remapea por `slug` del rol. La configuración sembrada por las migraciones (`private.access_roles`, `access_permissions`, `access_role_permissions`, `collector_access_schedule`) no se copia y debe ser idéntica en origen y destino. Cualquier tabla fuera de estas listas detiene la ejecución.
4. **S4 — Copia segura.** DEV se lee únicamente a través de una sola instantánea `REPEATABLE READ READ ONLY`. El destino se escribe en una sola transacción con `session_replication_role = replica`, para que los triggers y los chequeos de FK no vuelvan a correr sobre el historial. La ejecución se detiene si difieren el historial de migraciones o las definiciones de columnas, si el destino ya tiene filas en el conjunto de copia, o si origen y destino son el mismo proyecto.
5. **S5 — Prueba antes de confirmar.** Dentro de la misma transacción: ninguna fila huérfana en ninguna clave foránea de `public` y `private` (incluido `profiles` hacia `auth.users`), y cantidades exactas de filas y un digest md5 por tabla iguales a la instantánea de DEV. Cualquier fallo revierte todo. Por defecto es un simulacro que siempre revierte; solo `--commit` con `--confirm-target=<etiqueta>` persiste. Un `verify` de solo lectura repite los chequeos e imprime una conciliación por cobrador: clientes, préstamos activos, saldo pendiente, monto cobrado, clientes en lista negra.
6. **S6 — Orden del corte.** Sin ensayo en un destino descartable (decisión del usuario, L15); el simulacro en PROD (`migrate data` sin `--commit`) es la compuerta obligatoria antes del commit. Después, el corte real después de las 20:00 con DEV congelado, la conciliación por cobrador para el cliente, y el borrado de DEV tras la aceptación. El usuario ejecuta cada paso con sus propias credenciales; el agente no ejecuta el script (L11).
7. **S7 — Límite de la entrega.** El agente nunca ejecuta el script ni escribe en PROD. Desde L19 puede leer PROD por el MCP de solo lectura que configuró el usuario. Los secretos viven solo en `supabase/data-migration/.env`, ignorado por git. No hay datos de clientes en el repositorio, en los logs ni en la memoria. Los cambios quedan sin commitear.
8. **S8 — Volver a copiar sobre un PROD que ya tiene datos.** "entonces el script que hicimos para llenar prod aun funciona o hay que hacer ajustes ayudame con eso".
   - **Quién acepta `--replace`:** `preflight` y `data`. `verify` no lo necesita (S11) y lo rechaza, como cualquier opción que no le corresponde.
   - **Sin `--replace`:** el destino debe seguir vacío (S4).
   - **Con `--replace`:** `data` hace todo dentro de la misma transacción y en modo réplica. Primero borra en el destino todas las filas del conjunto de copia (S3). Después hace la misma copia, los mismos chequeos y la misma verificación de S4-S5.
   - **Atomicidad:** si algo falla se revierte todo, así que PROD nunca queda a medio copiar.
   - **Lo que nunca toca:** la configuración sembrada y `auth.users`.
   - **Simulacro por defecto:** solo `--commit --confirm-target=<etiqueta>` persiste.
   - **Bloqueo:** antes de comparar, `data --replace` bloquea las tablas del conjunto de copia contra escrituras (`exclusive mode`) y espera el bloqueo como máximo 10 segundos (`lock_timeout`). Si otra transacción lo retiene, termina sin escribir y se puede repetir (L22).
   - **Secuencia de auditoría:** en este modo la secuencia de `private.audit_log.id` nunca retrocede. Se alinea al mayor valor entre el máximo id copiado y su valor actual. El motivo es que `setval` no se revierte: si el commit falla después de alinear, PROD conserva sus filas, y con la secuencia por debajo de ellas cada ingreso o cambio de PIN fallaría por id duplicado (L20).
9. **S9 — Nada propio de PROD se pierde sin aviso.** Antes de borrar, y también en `preflight --replace`, la herramienta compara el destino con la instantánea de DEV. En `data`, esa comparación se hace dentro de la transacción de escritura, con las tablas del conjunto de copia bloqueadas contra escrituras concurrentes. **Permitido, y se informa con cantidades:** (a) el estado de credenciales de los perfiles que existen en ambos lados (`must_change_pin`, `credentials_invalid_before`, `failed_pin_attempts`, `pin_locked_at`, `pin_locked_until`, `pin_changed_at`), que se conserva (S10); (b) las filas de `private.audit_log` del destino que no están en DEV y son UPDATE sobre `profiles` que solo cambiaron esas columnas y `updated_at` (ingresos y cambios de PIN), que se descartan. **Bloquea** (termina con error, nombra tabla y cantidad y no escribe nada): cualquier otra fila del destino cuya clave primaria no esté en DEV; cualquier otra fila de `private.audit_log` o de `private.access_control_audit_log` del destino que no esté en DEV; una fila de `cash_expenses` o `cash_allowance_requests` cuyo `updated_at` en el destino sea posterior al de DEV.
10. **S10 — Credenciales de PROD.**
    - **Las seis columnas de credenciales:** `must_change_pin`, `credentials_invalid_before`, `failed_pin_attempts`, `pin_locked_at`, `pin_locked_until` y `pin_changed_at`. Se definen una sola vez y son estado de cada entorno, porque describen el PIN que vive en el `auth.users` de ese entorno.
    - **Perfiles que ya existen en el destino:** conservan esas seis columnas del destino, en lugar del reseteo de S2.
    - **Perfiles nuevos en DEV:** reciben el reseteo de S2, que no cambia; `pin_changed_at` se sigue copiando de DEV, como en la primera copia.
    - **`users` sigue siendo idempotente:** solo crea los usuarios de DEV que faltan en el destino y nunca modifica los existentes.
11. **S11 — `verify` y los chequeos de S5.** Cada tabla del conjunto de copia debe ser igual a DEV, más la conciliación por cobrador. En todos los modos, los perfiles se comparan sin las seis columnas de credenciales de S10. Antes se dejaban fuera solo las cinco del reseteo de S2; `pin_changed_at` se agrega porque cambia con cada cambio de PIN en PROD (L20). Por eso `verify` no depende del modo de la copia.

## Tareas

- [x] **T1** — S1-S7: este documento y su copia en Engram `odd/dev-to-prod-data-migration/tasks`. Ruta: en línea.
- [x] **T2** — S2-S5: módulo de planificación puro (etiquetas de proyecto, confirmación de commit, clasificación de tablas, diferencias de conjuntos, plan de usuarios, comparación de instantáneas) con tests unitarios escritos antes. Ruta: en línea. Archivos: `supabase/data-migration/plan.ts`, `plan_test.ts`. Evidencia: L7.
- [x] **T3** — S2-S5: capa de base de datos y CLI con `preflight`, `users`, `data` y `verify`. Ruta: en línea. Archivos: `supabase/data-migration/db.ts`, `migrate.ts`, `deno.json`, `deno.lock`, `.env.template`. Evidencia: L7, L8.
- [x] **T4** — S6: guía de ensayo, simulacro en PROD, corte, reversión y borrado de DEV. Ruta: en línea. Sección "Guía operativa" más abajo; referencia de comandos en `supabase/data-migration/README.md`.
- [ ] **T5** — S1-S6: ensayo y corte. Responsable: el usuario (L11). El runbook vuelve obligatorio el ensayo (L12). Docker no está instalado (L9), así que hace falta Docker Desktop o un proyecto descartable de Supabase. Preflight contra PROD: OK (L14). Ensayo omitido por decisión del usuario (L15). Datos copiados y verificados en PROD (L17); faltan la prueba de ingreso, el bloqueo de DEV y la entrega de los PIN. Los usuarios siguieron operando en DEV después del corte (L19): antes de pasar a PROD hay que re-sincronizar con `--replace` (S8-S11, guía "Re-sincronización"). Re-sincronización confirmada con `The target matches DEV.` (L25); faltan el ingreso en PROD, el bloqueo de DEV, las correcciones de carga, la conciliación al cliente y la rotación de credenciales.
- [x] **T6** — S1-S7: verificación independiente. Riesgo: ítems 1 (datos que no se pueden reconstruir), 2 (credenciales) y 5 (entorno de producción). Ruta: verificador delegado sobre el código antes de cualquier ensayo. Evidencia: L12, L13.
- [x] **T7** — S8-S11: `--replace` en `preflight` y `data`, con el resguardo de S9, las seis columnas de credenciales de S10 (conservadas en el destino y excluidas de los digests), la secuencia que no retrocede (S8) y `verify` sin cambios de modo (S11). Primero los tests unitarios de la lógica pura, después el código. Incluye una prueba de punta a punta del reemplazo entre dos Postgres en memoria, fuera del repositorio, y el README. Ruta: delegada (disparador: respaldo de contexto de la sesión). Riesgo: ítems 1 (borra datos en PROD), 2 (credenciales) y 5 (entorno de producción). Pausada en L20 por una contradicción entre S10 y S11; se reanudó con las especificaciones corregidas. Sin commit, por la estrategia de este documento. Evidencia: L22.
- [x] **T8** — S8-S11: verificación independiente de T7. Ruta: verificador delegado. Sin bloqueantes. Evidencia: L23.

## Guía operativa (runbook)

Responsable: el usuario. Ejecutar todos los comandos desde la raíz del repositorio. `migrate` en los ejemplos equivale a `pnpm exec deno task --config supabase/data-migration/deno.json migrate`. `<prod-ref>` es el ref del proyecto PROD; `preflight` lo muestra como etiqueta del destino.

### 0. Configuración

1. `Copy-Item supabase/data-migration/.env.template supabase/data-migration/.env` y completar `SOURCE_DB_URL` (DEV), `TARGET_DB_URL`, `TARGET_API_URL` y `TARGET_SECRET_KEY` (los del destino). Usar cadenas del Session pooler (puerto 5432). Codificar en porcentaje los caracteres especiales de las contraseñas (`@` como `%40`, `,` como `%2C`, `#` como `%23`, `/` como `%2F`, `?` como `%3F`); ver L13. Nunca commitear `.env`.
2. Opcional: `pnpm exec deno task --config supabase/data-migration/deno.json test` (21 tests unitarios).

### 1. Precondiciones

- Mergear `dev` en `main`. El workflow de producción aplica las 46 migraciones y despliega las Edge Functions en PROD.
- PROD no tiene datos de negocio ni usuarios de Auth para estos DNI.
- Los backups de PROD se pueden restaurar (los backups diarios requieren el plan Pro).

### 2. Ensayo (omitido por decisión del usuario, L15)

El usuario decidió ir directo a PROD. El simulacro del paso 5 debe pasar antes de cualquier `data --commit`, y DEV sigue siendo la base de trabajo hasta que `verify` y una prueba de ingreso en PROD salgan bien. El procedimiento original queda como referencia:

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

### Re-sincronización (PROD ya tiene una copia)

Responsable: el usuario. Usa `--replace` (S8-S11), que vuelve a copiar sin vaciar PROD a mano.

0. **Mismas migraciones en DEV y PROD**, porque `preflight` lo exige. El 2026-12-07, DEV tiene 47 y PROD 46 (L19). Primero pasa el CI del PR. Después, la migración de auditoría y su corrección llegan a PROD con el deploy normal (merge a `main`), y la corrección se aplica en DEV con `pnpm supabase db push --linked`.
1. `migrate preflight --replace`: es de solo lectura y se puede correr en cualquier momento. Tiene que terminar en `Preflight OK.` y listar dos cosas: lo que se conserva (las credenciales de los perfiles de PROD) y lo que se descarta (los ingresos y cambios de PIN propios de PROD). Si informa cualquier otra actividad en PROD, se detiene: nadie debió operar ahí, así que hay que revisarlo antes de seguir.
2. Ventana de corte: después de las 20:00 o el domingo, con DEV congelado.
3. `migrate users`: no debería haber usuarios por crear. Si aparecen, correr `users --commit --confirm-target=<prod-ref>` y entregar esos PIN en privado.
4. `migrate data --replace`: es el simulacro y tiene que terminar OK. Bloquea las tablas mientras corre, unos segundos, y en ese lapso un ingreso o un cambio de PIN en PROD espera; por eso va dentro de la ventana.
5. `migrate data --replace --commit --confirm-target=<prod-ref>`.
6. `migrate verify` de inmediato, antes de la medianoche en Lima.
7. Esa misma noche todos pasan a PROD, con el PIN que ya tienen ahí: URL de producción y, si la app estaba instalada desde DEV, reinstalarla. También se bloquea DEV, desactivando a los cobradores en DEV o pausando el proyecto. Si DEV sigue disponible, se repite lo de L19.

Reversión: DEV no cambia, así que si algo sale mal después del `--commit` se corrige y se repite `data --replace`.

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
- **L14 — 2026-12-06 (preflight real, T5 en curso):** el usuario ejecutó `migrate preflight` desde su PC contra DEV `idwbhwfyfvyaqsefvlnc` y PROD `ejjcfvxlmwrdukthjxbd`: `Preflight OK.` PROD está vacío, con el mismo esquema y la misma configuración sembrada; `Auth users: 0 ready in the target, 4 to create.` Filas en DEV a esa hora: profiles 4, customers 244, loans 287, installments 6584, payments 835, payment_allocations 3185, cash_movements 1132, cash_closures 1, cash_expenses 1, cash_allowance_requests 2, correction_requests 8, correction_request_reads 1, private.audit_log 354, private.access_control_audit_log 0, private.profile_access_roles 2. DEV sigue en uso, así que estos números van a crecer hasta el corte. Lecciones de configuración: la conexión directa `db.<ref>.supabase.co` solo tiene registro AAAA y falla en redes solo IPv4 (`getaddrinfo ENOTFOUND`); hay que usar el Session pooler de cada proyecto, con usuario `postgres.<ref>` y el host que muestra el dashboard (DEV y PROD están en regiones distintas). Las credenciales se escribieron por error en `.env.template` (archivo versionado); se movieron a `.env` sin llegar al stage ni a un commit. Como pasaron por la conversación con el agente, la contraseña de la base y la secret key de PROD se deben rotar después del corte, y hay que actualizar el secret `SUPABASE_DB_URL` de GitHub. Pendiente: el ensayo obligatorio (paso 2) antes de cualquier `--commit` en PROD.
- **L15 — 2026-12-06 (usuario, cambio de S6):** "es necesario el ensaño ? vamos directo". Se omite el ensayo en un destino descartable. Análisis: PROD está vacío (L14) y el script nunca escribe en DEV, así que lo que queda sin probar antes del corte es solo el `COMMIT` en sí, el `verify` posterior y el ingreso con PIN temporal. El simulacro en PROD (paso 5) ejercita el modo réplica, los inserts reales y todos los chequeos, y luego revierte. Condiciones: (1) `migrate data` sin `--commit` debe terminar en `Dry run OK` antes del commit; (2) `verify` justo después del commit, antes de la medianoche en Lima y antes de que alguien cambie su PIN; (3) DEV no se bloquea hasta que `verify` y una prueba de ingreso en PROD salgan bien. Si algo falla después del commit, nadie usa PROD y se sigue trabajando en DEV; sin backups (plan gratuito), volver PROD a vacío se resuelve aparte, sin presión. Como el domingo no se opera, el corte puede hacerse a cualquier hora de ese día, no solo después de las 20:00.
- **L16 — 2026-12-06 (corte en curso, bug corregido):** `users --commit` creó los 4 usuarios de Auth en PROD (`0 users already exist in the target; 4 to create`, `All users exist in the target`). El simulacro `migrate data` falló antes de escribir: `cannot call json_populate_recordset on a scalar`. Causa raíz: con `prepare: false`, postgres.js 3.4.10 describe primero la sentencia (`connection.js:241`, `describeFirst`), recibe del servidor el tipo `json` para `$1::json` y aplica su serializador `JSON.stringify` (`types.js:19`) al texto que ya era JSON; Postgres recibe un string JSON escalar. Corrección en `db.ts`: `$1::text::json` en los dos inserts (`json_populate_recordset` y `json_to_recordset`); así el parámetro es `text` y la conversión la hace Postgres. Evidencia, con un Postgres en memoria (PGlite por socket) y la misma postgres.js con `prepare: false`, fuera del repositorio: RED, `$1::json` reprodujo el mismo error en las dos funciones; GREEN, `$1::text::json` copió filas idénticas (md5) con tildes, ñ, comillas, barra invertida, `numeric(12,2)`, `null`, `uuid`, `enum`, `text[]`, `jsonb`, `timestamptz` con microsegundos, columna generada excluida e identidad con `overriding system value`; `setval(pg_get_serial_sequence($1, $2), ...)` dejó la siguiente identidad en 3 de 3. Después: 12/12 tests, `deno check --frozen`, `deno lint` y Prettier limpios. Este era el riesgo que cubría el ensayo omitido (L15); el simulacro en PROD lo detuvo sin escribir nada. Los PIN temporales aparecieron en una captura compartida en la conversación: entregarlos recién después de `verify` y que cada persona lo cambie en su primer ingreso (el sistema lo obliga). Siguiente paso: repetir `migrate data`.
- **L17 — 2026-12-06 00:31 (corte confirmado):** `migrate data --commit --confirm-target=ejjcfvxlmwrdukthjxbd` → `Preflight OK.`, `Committed. Identity sequences aligned: private.audit_log.id.` Inmediatamente después, `migrate verify` → las 15 tablas con la misma cantidad de filas y `identical = true` (profiles 4, customers 244, loans 287, installments 6584, payments 835, payment_allocations 3185, cash_movements 1132, cash_closures 1, cash_expenses 1, cash_allowance_requests 2, correction_requests 8, correction_request_reads 1, private.audit_log 354, private.access_control_audit_log 0, private.profile_access_roles 2), `The target reconciliation matches.` y `The target matches DEV.` Conciliación agregada de los 2 cobradores: 244 clientes, 236 préstamos activos, saldo pendiente S/ 98,853.50, cobrado S/ 85,706.50, 141 clientes en lista negra. Pendiente de T5: prueba de ingreso en PROD, bloqueo de DEV, entrega de los PIN, envío de la conciliación al cliente, rotación de credenciales y commit de la corrección de `db.ts`.
- **L18 — 2026-12-07 (usuario):** "entonces el script que hicimos para llenar prod aun funciona o hay que hacer ajustes ayudame con eso"
- **L19 — 2026-12-07 (evidencia, MCP de solo lectura en DEV y en PROD; el usuario habilitó el de PROD ese día):**
  - **Siguieron en DEV.** Después del corte de L17 los usuarios siguieron operando en DEV.
  - **PROD solo tuvo ingresos y cambios de PIN:** 22 filas de `private.audit_log`, todas UPDATE de `profiles`: 12 verificaciones de PIN correctas, 6 fallidas y 4 cambios de PIN. Las 4 cuentas ya tienen PIN propio (`must_change_pin = false`) y ninguna está bloqueada. Ninguna otra tabla del conjunto de copia tiene filas nuevas ni modificadas.
  - **Lo que acumuló DEV desde el corte:** 1 cliente, 6 préstamos, 97 pagos, 105 movimientos de caja, 1 gasto o viático y 13 filas de auditoría. No hay perfiles ni usuarios de Auth nuevos.
  - **Por qué la herramienta no sirve tal como está:** `preflight` y `data` se detienen si el destino tiene filas (S4). Además, DEV tiene 47 migraciones y PROD 46: el usuario aplicó en DEV la de auditoría, `20261208002022`, el 2026-12-07, en la versión `ef95960`, anterior a su corrección (ver `odd/tasks/audit-module.md`).
  - **Decisión 1: modo `--replace` atómico con resguardo (S8-S11)**, en lugar de vaciar PROD a mano con SQL. Un borrado manual en el editor del proyecto equivocado vaciaría DEV, que hoy es la base viva.
  - **Decisión 2: se conservan los PIN de PROD (S10)**, para no obligar a las 4 personas a cambiarlo de nuevo. Las filas de auditoría propias de PROD (ingresos y cambios de PIN de prueba) se descartan y se informan.
- **L20 — 2026-12-07 (el escritor de T7 se detuvo antes de editar; el padre verificó y decidió):**
  - **Contradicción:** S10 conservaba `pin_changed_at` del destino, pero los digests de `profiles` solo dejaban fuera las cinco columnas del reseteo de S2 (`PROFILE_RESET_COLUMNS`, `plan.ts:32`; `digestColumns`, `plan.ts:173`). Lo usan `readStats` (`db.ts:199`), el chequeo de S5 dentro de la transacción y `verify`.
  - **Por qué rompía el reemplazo:** `service_complete_pin_change` escribe `pin_changed_at = clock_timestamp()` (`20261112143117_temporize_pin_lockout.sql:294`) y PROD tuvo 4 cambios de PIN (L19). Así, `data --replace` siempre revertiría con `public.profiles: content differs from DEV.`
  - **Quién lee la columna:** verificado con grep, `pin_changed_at` solo lo escriben las funciones de cambio de PIN. Lo leen únicamente la clasificación y las etiquetas de la auditoría; ningún chequeo de acceso, RLS ni pantalla lo usa.
  - **Decisión del padre (opción B):** `pin_changed_at` se trata como las otras cinco columnas, conservado en el destino y fuera de los digests en todos los modos. Es estado de cada entorno y en PROD dice la verdad, mientras que el valor de DEV ahí sería falso. Se reescribieron S10 y S11.
  - **Opción descartada (A):** copiar el valor de DEV dejaba `verify` igual, pero guardaba en PROD una fecha de cambio de PIN que no corresponde a su PIN.
  - **`verify` sin `--replace`:** como no depende del modo, deja de aceptar `--replace`. Una opción que no hace nada es justo lo que la verificación trata como bloqueante. Se reescribió S8.
  - **Secuencia:** el escritor también encontró que `setval` no es transaccional. La alineación ya corre solo justo antes de un commit real (`migrate.ts:195-196`, `db.ts:264`), así que el simulacro no la mueve. Pero si el commit fallara después de alinear, en modo `--replace` PROD conservaría sus filas con la secuencia por debajo. Por eso, en `--replace`, la secuencia nunca retrocede (S8).
  - **Comprobado por el escritor:** `private.audit_update()` guarda `table_name = 'profiles'` sin esquema y omite los UPDATE sin cambios; `touch_updated_at` siempre cambia `updated_at`, así que S9(b) describe las filas de L19. Hay que vaciar con DELETE, porque las tablas sembradas de roles referencian `profiles` y TRUNCATE fallaría. `users` ya es idempotente y está cubierto por un test.
- **L21 — 2026-12-07 (evidencia, MCP de solo lectura en PROD):** las 22 filas de `private.audit_log` propias de PROD son todas UPDATE de `profiles`. Sus columnas cambiadas son:
  - **6 filas** (`failed PIN verification`): `{failed_pin_attempts, updated_at}`.
  - **4 filas** (`PIN changed`): `{credentials_invalid_before, must_change_pin, pin_changed_at, updated_at}`.
  - **2 filas** (`successful PIN verification`): `{failed_pin_attempts, updated_at}`.
  - **10 filas** (`successful PIN verification`): solo `{updated_at}`.

  S9(b) se interpreta como un **subconjunto** de las seis columnas de credenciales más `updated_at`: una fila que solo cambió `updated_at` está permitida. Se avisó al escritor y se pidió un test unitario para ese caso.
- **L22 — 2026-12-07 (evidencia de T7, escritor delegado):**
  - **Archivos:** `plan.ts`, `plan_test.ts`, `db.ts`, `migrate.ts` y `README.md`, sin stage. `deno.json` y `deno.lock` no cambiaron.
  - **Diseño:**
    - El resguardo de S9 es una función pura, `checkReplace`. Compara por clave primaria; las dos tablas de auditoría, por id y md5 de la fila; gastos y viáticos, por clave y `updated_at`.
    - `data --replace` corre en una sola transacción, en este orden: normaliza la sesión; bloquea las 15 tablas en `exclusive mode` con `lock_timeout = '10s'`; corre `checkReplace` contra la misma instantánea de DEV que se copia; lee las credenciales del destino; borra con DELETE, hijos primero y en modo réplica; copia DEV (con el reseteo de S2); restaura las seis columnas a los perfiles que el destino ya tenía; y corre los chequeos de S5.
    - La restauración va en modo réplica, así que no deja fila de auditoría ni cambia `updated_at`.
    - Al final revierte si es un simulacro; si no, alinea la secuencia sin hacerla retroceder y confirma.
  - **Tests:** RED 1, no compilaba (10 errores de tipos). RED 2, con stubs: 11 en verde y 10 fallidos. GREEN: 21/21, los 12 de antes (2 con la expectativa ajustada a L20) más 9 nuevos, entre ellos el caso de L21 en que solo cambia `updated_at`. `deno check --frozen` y `deno lint` limpios; Prettier limpio en los 5 archivos. El padre repitió la tarea `test`: 21/21.
  - **Punta a punta**, con dos PGlite 0.6.1 servidos con pglite-socket 0.3.1, las 48 migraciones y datos ficticios, todo fuera del repositorio:
    - (a) Primera copia: igual que antes.
    - (b) Reemplazo con actividad en los dos lados (28 filas de auditoría propias del destino, del mismo tipo que las de L21). `preflight --replace` informa qué conserva y qué descarta. El simulacro no cambia nada: md5 de las 15 tablas y secuencia iguales. Con el commit, `verify` dice `The target matches DEV.`, se conservan las credenciales y el siguiente insert de auditoría recibe un id nuevo. Se simuló una falla después de alinear: con la regla vieja, la secuencia bajaba de 38 a 14 y el siguiente ingreso fallaba por `audit_log_pkey`; con la nueva quedó en 38.
    - (c) Un pago propio del destino bloquea, tanto en `preflight` como dentro de la transacción, y el md5 de las 15 tablas no cambia.
    - (d) Sin `--replace`, un destino con datos sigue frenando.
  - **Desvíos aceptados por el padre:**
    - `lock_timeout` de 10 s, ahora en S8 y en el README.
    - `migrate.ts` exporta `preflight`, `data` y `verify`, y solo ejecuta `main()` al invocarse directamente.
    - `preflight --replace` lee los dos lados en una instantánea `repeatable read` con la sesión normalizada.
    - Una secuencia nunca usada que va adelante se guarda como `{N-1, true}`, que da el mismo siguiente id.
  - **Sin probar:** un escritor concurrente frenado por el bloqueo, porque PGlite tiene un solo backend.
  - **Sobre el README:** al escritor le bloquearon tarde el acceso a `plan_test.ts`, al README y a su carpeta temporal. El padre sí pudo leer el README y agregó la frase del `lock_timeout`.
- **L23 — 2026-12-07 (verificación independiente de T8, sin bloqueantes):**
  - **Veredicto:** S8, S9, S10 y S11 se cumplen; S1-S7 siguen valiendo. 116/116 chequeos de sonda. El repositorio no cambió (mismo `git status`, mismos hashes) y `.env` nunca se abrió.
  - **Primera copia:** la versión base (HEAD) y la nueva imprimen lo mismo y dejan el mismo destino. Sin `--replace`, un destino con datos frena con el mismo error de siempre.
  - **Simulacro de `data --replace`:** deja el destino idéntico byte a byte, secuencia incluida.
  - **Commit:**
    - `verify` dice `The target matches DEV.`
    - No cambian la configuración sembrada, `auth.users` ni el historial de migraciones.
    - Los perfiles existentes conservan las seis columnas del destino; el perfil nuevo recibe el reseteo de S2 y el `pin_changed_at` de DEV.
    - Las asignaciones de rol coinciden con DEV por slug, aun con ids de rol distintos.
    - Desaparecen las filas de auditoría propias del destino.
    - La secuencia que iba adelante se queda (40) y el siguiente ingreso recibe 41; si DEV va adelante, la secuencia avanza (de 40 a 43).
  - **Resguardo:**
    - 8 casos que deben bloquear, probados dos veces: antes de `preflight` y entre `preflight` y la transacción bloqueada. Los 16 bloquearon con el md5 sin cambios y sin mostrar contenido de filas.
    - Permite lo que debe permitir, incluidas 6 filas de credenciales cuyo id coincide con otra fila de DEV.
  - **Atomicidad:** un CHECK propio del destino que una fila de DEV viola hace fallar la copia después del DELETE, y el destino queda idéntico. Una falla forzada después de `setval` revierte todo, la secuencia no baja y el siguiente ingreso funciona.
  - **Más casos:** `--replace` sobre un destino vacío equivale a una primera copia, y un segundo reemplazo seguido no cambia nada. 9 casos de la CLI con URLs falsas y `--deny-net` terminaron con el mensaje esperado y sin mostrar contraseñas ni cadenas de conexión.
  - **Comandos:** `test` 21/21; `deno check --frozen` y `deno lint` limpios; Prettier limpio.
  - **Advertencias:**
    - A1, regla de S9 tal como está escrita: si DEV y el destino editaron el mismo gasto o viático y la edición de DEV es posterior, la del destino se reemplaza sin aviso. PROD no tiene ninguna (L19).
    - A2, previo al cambio: `--hide-pins` se acepta y se ignora en `preflight`, `data` y `verify`, igual que en la versión base.
    - A3: el conteo de tests del paso 0 del runbook decía 12; se corrigió a 21.
    - A4, revisado solo en el código porque PGlite tiene un solo backend: el bloqueo frena escrituras y `SELECT … FOR UPDATE`, pero no lecturas. El simulacro toma el mismo bloqueo; se agregó la nota al paso 4 de la re-sincronización.
  - **Limpieza:** el padre detuvo los dos servidores que dejó el escritor (PID 29468 y 45804) y el proceso que dejó el verificador (PID 32652, que el verificador confirmó como suyo), y borró las dos carpetas temporales.
- **L24 — 2026-12-08 00:55 (paso 0 de la re-sincronización cumplido; evidencia por MCP de solo lectura y GitHub):**
  - **Merge y deploy:** el usuario mergeó `dev` en `main` (PR #59, `c49873e`), con los cambios de T7 y las migraciones de auditoría. "Deploy Production" (run 47997205707) terminó en verde: migraciones, Edge Functions, Cloudflare y prueba de humo.
  - **Mismas migraciones:** DEV y PROD tienen las mismas 49, hasta `20261208043457_search_normalization.sql`.
  - **Mismas funciones de auditoría:** `private.audit_changes` (`f16bb9e1…`) y `public.admin_list_audit_events` (`5113e1b7…`) son iguales en DEV y en PROD. La segunda la volvió a definir la migración de búsqueda, y en PROD conserva la corrección de las altas, la línea de `audit.view` como primera sentencia y la falta de `EXECUTE` para `anon`.
  - **Lo que debería informar el resguardo de S9 en PROD:** 22 filas de auditoría propias, todas descartables (solo credenciales), y ninguna bloqueante. No hay pagos, clientes, préstamos, movimientos ni cambios de acceso propios.
  - **DEV:** el último pago es del 2026-12-07 a las 18:52 (Lima). Los dos errores de carga de L19 siguen sin corregir (la renovación con 2 cuotas y el cliente duplicado); se copian tal cual y se corrigen en PROD.
- **L25 — 2026-12-08 ~00:58 (re-sincronización confirmada; salida del usuario y evidencia por MCP de solo lectura):**
  - **Salida de `migrate verify`:** las 15 tablas son idénticas: profiles 4, customers 245, loans 293, installments 6694, payments 932, payment_allocations 3363, cash_movements 1237, cash_closures 1, cash_expenses 1, cash_allowance_requests 3, correction_requests 8, correction_request_reads 1, private.audit_log 367, private.access_control_audit_log 0 y private.profile_access_roles 2. Imprimió `The target reconciliation matches.` y `The target matches DEV.`
  - **Conciliación por cobrador:** 159 + 86 clientes, 152 + 83 préstamos activos, saldo pendiente S/ 63,764.00 + S/ 33,287.50 y cobrado S/ 64,216.00 + S/ 26,652.50. Hay 84 + 63 clientes en lista negra.
  - **Etiqueta `[dry run]` de `verify`:** es solo la etiqueta del modo. `verify` no acepta `--commit` y nunca escribe.
  - **Comprobado en PROD:**
    - El último pago es del 2026-12-07 a las 18:52, igual que en DEV.
    - Los 4 perfiles conservan su estado de credenciales de PROD (S10): ninguno tiene PIN temporal pendiente, los 4 conservan su `pin_changed_at` de PROD y ninguno está bloqueado. `auth.users` sigue con 4 filas.
    - El id máximo de `private.audit_log` es 371 y la secuencia quedó en 380 (`is_called = true`), así que no retrocedió (S8) y el siguiente ingreso recibe 381.
    - Las filas propias de PROD de ingresos y cambios de PIN se descartaron, y no hubo ingresos después del reemplazo.
    - La renovación con 2 cuotas llegó tal cual: hay que corregirla en PROD.
  - **Pendiente de T5:**
    - Que todos pasen a PROD y se haga una prueba de ingreso.
    - Bloquear DEV, desactivando a los cobradores o pausando el proyecto.
    - Corregir en PROD los dos errores de carga de L19.
    - Enviar la conciliación al cliente.
    - Rotar la contraseña de la base de PROD y su secret key, y actualizar `SUPABASE_DB_URL` en GitHub (L14).
