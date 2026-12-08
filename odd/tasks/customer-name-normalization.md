# Normalización de nombres (mayúsculas)

Objetivo: que `customers.full_name` y `profiles.full_name` se guarden siempre con mayúscula inicial por palabra, desde cualquier camino de escritura, y corregir una sola vez los nombres que ya existen.
Rama: `ray` (el usuario hace sus propios commits; el agente no hace stage ni commit). Entrega: commits del usuario; al mergear a `main`, `deploy-production.yml` aplica la migración en PROD.
Pruebas: pgTAP (`supabase test db` sobre un stack local aislado en WSL, `project_id` `cobranza-pro-sbtest`), `pnpm test:ci`, `pnpm build`.

## Especificaciones

- **S1** — L1: "y tambien esto 1. Después la **normalización de nombres**: es una sola migración de bajo riesgo." Pedido original en L2: "ademas que los nombres esten capitalizados por que veo apellidos con minuscula entonces si ellos lo guardan asi automaticamente se guarde en mayuscula eso no afectaria a nada no ?? pero ien eso de capitalizado se hace para los nuevos pero para lo que ya existe que hacemos ???"
- **S2** — Regla (propuesta en L3, aceptada en L1), textual:
  - "Cada palabra empieza con mayúscula."
  - "'de/del/la/las/los/y' van en minúscula cuando no son la primera palabra."
  - "Las palabras con mayúsculas mezcladas, como 'McDonald', se dejan como están."
  - "Los espacios dobles se reducen a uno."

  Precisión: "mayúsculas mezcladas" = empieza con mayúscula y tiene otra mayúscula después (`McDonald`). `jOSE` → `Jose`; `ANGIE` → `Angie`.
  - Guion: cada parte lleva su mayúscula (`José-María`).
  - Apóstrofo: sigue la regla de palabras de ICU (`o'neill` → `O'neill`). Si se escribe `O'Neill`, se conserva por la regla de mayúsculas mezcladas.

  "La regla **no corrige errores de escritura**": no agrega tildes ni corrige letras. Un nombre en blanco queda en blanco; no se agrega un error nuevo.
- **S3** — "**Dónde hacerlo:** en un **trigger de la base**, no en Angular." Se aplica en cada INSERT y en cada UPDATE de `full_name` de `public.customers` y `public.profiles`, venga de donde venga:
  - inserción directa del formulario admin;
  - RPC del cobrador;
  - Edge Function `admin-create-collector`;
  - edición de cobradores;
  - migraciones.

  La herramienta de copia DEV→PROD corre con `session_replication_role = replica`, así que en las copias no corre ningún trigger: conservan la escritura de origen, que ya viene normalizada porque DEV recibe esta misma migración (L6).
- **S4** — Datos existentes: "una migración nueva que crea el trigger y normaliza los nombres existentes, con motivo de auditoría".
  - Prueba en seco en PROD (2026-12-08): cambian 95 de 246 clientes y 2 de 2 cobradores.
  - Motivo de sistema (inglés, como los demás): `Name capitalization normalized`. Auditoría lo muestra traducido y con actor "Sistema".
  - El evento "Cliente registrado" sigue mostrando el nombre original con que se creó.
- **S5** — No debe cambiar (verificado en L3):
  - no se invalidan sesiones (solo un cambio de rol sube `credentials_invalid_before`);
  - el DNI sigue siendo la única clave única;
  - las búsquedas ya ignoran mayúsculas y tildes;
  - `auth.users` no guarda el nombre.

## Tareas

| ID | Specs | Ruta | Estado | Evidencia |
|---|---|---|---|---|
| T1 | S2–S5 | en línea | hecho | RED: `person_name_normalization_test.sql` sin migración → "planned 16 tests but ran 0" (no existe `private.normalize_person_name`). GREEN: `migration up` + test → 16/16. Backfill probado aparte sobre datos ensuciados con el trigger apagado: una fila de `audit_log` con motivo `Name capitalization normalized`, actor nulo, antes `ROSA delia  huaman de la ponce` y después `Rosa Delia Huaman de la Ponce`; el motivo no queda en la sesión después del bloque. Prueba en seco con la regla final en PROD: 95/246 clientes y 2/2 cobradores (igual que S4). |
| T2 | S4 | en línea | hecho | RED: `audit-labels.spec.ts` con el motivo nuevo en la lista de motivos de sistema → 1 falla (devolvía el texto en inglés). GREEN: 17/17. Nota agregada en `AGENTS.md` (convenciones de `supabase/`). |
| T3 | S1–S5 | verificador independiente (riesgo ítem 1: modifica datos guardados existentes) | hecho | S1–S5 pasan:<br>• 24 casos de la regla, idempotente.<br>• Cinco caminos de escritura normalizan.<br>• El backfill deja `audit_log` con el motivo y actor nulo, sin motivo pegado en la sesión.<br>• Auditoría conserva el nombre original en "Cliente registrado".<br>• `credentials_invalid_before`, `must_change_pin`, `role` y `active` no cambian.<br>• PROD estimado: 95/246 clientes.<br>Aviso A4 (las copias DEV→PROD corren en modo `replica` y no disparan triggers) corregido en S3, en el comentario de la migración y en `AGENTS.md`. Aviso A8 aceptado (L6). |

## Bitácora

- **L1** (2026-12-08, usuario): "**Cómo prevenirlo (de más a menos impacto)** ejecuta estos puntos de como preveniir tambien lo que paso  1. **Control en la base al crear un cliente.** Si existe otro cliente con el mismo nombre normalizado, el mismo teléfono o un DNI a un dígito de distancia, la operación se frena y pide confirmar con un motivo, que queda auditado. No debe bloquear del todo, porque las familias comparten apellidos y teléfono. Va en Postgres para cubrir tanto la pantalla del admin como la del cobrador.
2. **Aviso en el formulario:** mientras escribe el nombre o el teléfono, mostrar "¿Es este cliente?" con las coincidencias.
3. **Préstamos recargados de papel:** separarlos de un préstamo nuevo, para que no descuenten dinero de la caja de hoy. Esta es una regla de negocio y la tendría que confirmar el cliente.
4. **Validar el formato:** DNI de 8 dígitos (o un tipo de documento aparte) y celular de 9 dígitos que empiece con 9.
5. **Reporte de "posibles duplicados"** para el admin, con estas mismas consultas, y alertas de solicitudes pendientes con más de X días.
6. **Doble toque en pagos:** `register_payment` no tiene clave de idempotencia. Encontré 29 pares de pagos iguales a menos de 20 segundos; como el monto es el de la cuota, parecen cuotas cargadas una por una y no errores, pero hoy nada lo impediría. DNI  siempre de 8 digitos solo es para peru y tambien esto 1. Después la **normalización de nombres**: es una sola migración de bajo riesgo. crea el ODD correspondiente pero si es necesario crea en 2 archivos que vaya deacuerdo al cambio por ejempo normalizacion de nombres no vas a meter con idempotencia o evitar el tema de coincidencias que encontramos"
- **L2** (2026-12-08, usuario, pedido de análisis previo): "Bien comentas que "**Doble toque en pagos:** `register_payment` no tiene clave de idempotencia" entonces analiza que tablas o transacciones deberia tener idempotencia y le falta , y si tambien es necesario añadir otra propiedad de operacion , eventos ?? que evite fallos a futuro ayudame con ese analisis , ademas que los nombres esten capitalizados por que veo apellidos con minuscula entonces si ellos lo guardan asi automaticamente se guarde en mayuscula eso no afectaria a nada no ?? pero ien eso de capitalizado se hace para los nuevos pero para lo que ya existe que hacemos ???"
- **L3** (2026-12-08): análisis de solo lectura en PROD.
  - Triggers de `customers`: `audit_update` crea una fila por UPDATE; `enforce_customer_access_permissions` no actúa sin rol de app (migración).
  - Triggers de `profiles`: `audit_insert`, `audit_update` y `assign_default_access_role`, este último solo por cambio de rol.
  - 0 usuarios con `full_name` en `auth.users`.
  - DEV y PROD usan el proveedor de locale ICU (`en_US.UTF-8`), así que `initcap` respeta tildes y ñ (`ÁNGEL ÑIQUE` → `Ángel Ñique`).
  - Ejemplos de la prueba en seco: `Carlos roque escobar` → `Carlos Roque Escobar`; `ANGIE LIDA isla gamarra` → `Angie Lida Isla Gamarra`; `Solorzano De La Cruz` → `Solorzano de la Cruz`; `Rubens  reyes arakaki` → `Rubens Reyes Arakaki`.
  - Errores de tipeo que la regla no corrige: "Fernándo", "Catañeda", "Bricrño", "Correrá".
- **L4** (2026-12-08): entorno.
  - No hay Docker en Windows. Las pruebas SQL corren en Docker de WSL (Ubuntu 24.04) con la CLI Linux 2.119.0 (la misma versión del `package.json`), en `~/.cache/cobranza-sbtest`, sobre una copia de `supabase/` con `project_id` `cobranza-pro-sbtest`.
  - No se tocan los contenedores `cobranza-pro` del usuario (detenidos hace 6 semanas).
  - Línea base: 32 archivos y 740 pruebas pgTAP en verde.
- **L5** (2026-12-08): verificación conjunta con las otras dos features.
  - pgTAP 35/801 y `db lint` sin errores.
  - `pnpm test:ci` 548/548 y `pnpm build` OK.
  - Efecto en tests existentes: `access_control_rbac_test.sql` insertaba `RBAC Client` y esperaba ese texto; ahora se guarda `Rbac Client`, así que el fixture pasa a `Rbac Client` (las siglas en mayúsculas se escriben como palabra).
- **L6** (2026-12-08): verificación independiente sin bloqueantes para esta feature.
  - Aviso A4 corregido en la documentación: la herramienta de copia (`supabase/data-migration/db.ts`) usa `session_replication_role = replica`, así que en las copias no corre el trigger.
  - Aviso A8 aceptado: `PéREZ` se conserva por la regla literal de mayúsculas mezcladas; en PROD no hay palabras así.
