# Prevención de clientes duplicados

Objetivo: evitar que el mismo cliente se registre dos veces (caso Wilder Frías Ruiz con dos DNI y otros tres en PROD), validar el formato de DNI y celular, y dar al admin un reporte de posibles duplicados.
Rama: `ray` (el usuario hace sus propios commits; el agente no hace stage ni commit). Entrega: commits del usuario; al mergear a `main`, `deploy-production.yml` aplica la migración en PROD.
Pruebas: pgTAP (`supabase test db` sobre un stack local aislado en WSL), `pnpm test:ci`, `pnpm build`.

## Especificaciones

- **S1** — L1, punto 1: "**Control en la base al crear un cliente.** Si existe otro cliente con el mismo nombre normalizado, el mismo teléfono o un DNI a un dígito de distancia, la operación se frena y pide confirmar con un motivo, que queda auditado. No debe bloquear del todo, porque las familias comparten apellidos y teléfono. Va en Postgres para cubrir tanto la pantalla del admin como la del cobrador."

  Criterios:
  - Mismo nombre: mismas palabras sin importar mayúsculas, tildes, espacios ni orden; mínimo 2 palabras.
  - Mismo teléfono: mismos 9 dígitos de celular. Un celular guardado con prefijo `51` también coincide.
  - DNI a un dígito: mismo largo y una sola posición distinta.
  - Se comparan también clientes inactivos.

  Confirmación:
  - Columna `customers.duplicate_confirmation_reason`, de 5 a 500 caracteres. Queda en la fila con su autor (`created_by`) y fecha.
  - Auditoría la muestra entre los valores de "Cliente registrado".

  Se conserva:
  - El mismo DNI exacto sigue dando el error de hoy ("Ya existe un cliente con ese DNI.").
  - Solo se controla al crear, como dice el pedido.
  - Las escrituras de servidor sin usuario de la app (migraciones, copias de datos) no se controlan, igual que `customers_enforce_access_permissions`.

  Seguridad (supuesto derivado de AGENTS.md: "Collector A must never be able to access Collector B's portfolio"):
  - Un cobrador solo se compara con su propia cartera y solo ve esos datos.
  - Los casos entre carteras aparecen en el reporte del admin (S4).
- **S2** — L1, punto 2: "**Aviso en el formulario:** mientras escribe el nombre o el teléfono, mostrar "¿Es este cliente?" con las coincidencias."
  - Aplica a "Registrar cliente" del admin y "Nuevo cliente" del cobrador.
  - Usa la misma regla de la base, con una espera de 400 ms mientras se escribe. También considera el DNI.
  - Si hay coincidencias, aparece un motivo obligatorio para registrarlo igual.
  - El cobrador puede abrir el cliente encontrado ("Ver cliente"), para renovar ahí en vez de duplicar.
- **S3** — L1, punto 4: "**Validar el formato:** DNI de 8 dígitos (o un tipo de documento aparte) y celular de 9 dígitos que empiece con 9." Aclaración en L1: "DNI  siempre de 8 digitos solo es para peru".
  - DNI: exactamente 8 dígitos, sin tipo de documento.
  - Celular: opcional; si se ingresa, 9 dígitos que empiezan con 9.
  - La base valida al crear y cuando cambia ese campo. Los datos viejos no se modifican ni bloquean otras ediciones: en PROD hay 1 DNI de 9 dígitos, 29 celulares con prefijo `51` y 1 celular que es un DNI.
  - Los formularios validan al crear y al editar: quien edite un cliente viejo debe corregir ese dato.
  - La RPC del cobrador pasa de aceptar 8 a 12 dígitos a exigir 8.
- **S4** — L1, punto 5: "**Reporte de "posibles duplicados"** para el admin, con estas mismas consultas".
  - Admin y supervisor con `clients.view`.
  - De solo lectura: cada par muestra las coincidencias, los dos clientes (DNI, nombre, celular, cobrador, estado, préstamo activo, fecha de alta) y el motivo si se registró confirmado.
  - Se abre desde Clientes.

Fuera de alcance, pendiente de decisión del usuario (L1):
- "3. **Préstamos recargados de papel:** separarlos de un préstamo nuevo, para que no descuenten dinero de la caja de hoy. Esta es una regla de negocio y la tendría que confirmar el cliente."
- "y alertas de solicitudes pendientes con más de X días."

## Tareas

| ID | Specs | Ruta | Estado | Evidencia |
|---|---|---|---|---|
| T1 | S1, S3, S4 | en línea | hecho | RED: `customer_duplicate_prevention_test.sql` → 13 fallas y corte en el test 16 (no existe la columna). Pasaban solo los 3 de comportamiento previo (escritura de servidor, celular opcional, edición de un cliente viejo). GREEN tras `db reset`: 31/31. Suite completa 35 archivos, 801/801, y `db lint --level error` sin errores. Ajustes en tests existentes: firma nueva en `collector_portfolio_rpcs_test.sql` y `schema_test.sql`; DNI `82000003`→`82000033` y `89200003`→`89200033` (a un dígito de otro cliente de la misma cartera); DNIs consecutivos `92000001…06`→`92000011…66` en `admin_dashboard_summary_test.sql`, que inserta fixtures con el `sub` del admin todavía puesto; nombre `RBAC Client`→`Rbac Client` (efecto de la feature de nombres). Diseño: los triggers distinguen escrituras de servidor por `auth.uid()` nulo, no por `current_app_role()`, porque `collector_create_customer_loan` no llama a esa función. |
| T2 | S1–S4 | en línea | hecho | RED: specs de los adaptadores (`supabase-possible-duplicate`, `supabase-client` creación, `supabase-collector-portfolio`) → módulo inexistente y TS2353 (`duplicateReason`). GREEN: 3 specs, 28/28. Tipos agregados a mano en `database.types.ts` (con `\| null` en teléfono y motivo, más precisos que el generador) en orden alfabético. Traducciones compartidas en `core/adapters/customer-data-errors.ts`. |
| T3 | S2, S3 | en línea | hecho | RED: `clients.spec.ts` (admin) → TS7053/TS2339 (`possibleDuplicates`, `duplicateReason`). GREEN: 6/6 (3 existentes + formato + motivo enviado + sin coincidencias igual que antes). `injectPossibleDuplicateLookup`: RED por módulo inexistente; GREEN 3/3 (pausa de 400 ms, `refresh()`, limpieza y fallo). Componente compartido `shared/ui/possible-duplicates`. El atributo `maxlength` no se puede usar con `[formField]` (NG8022), así que el largo lo controla el patrón. |
| T4 | S2, S3 | en línea | hecho | RED: `modules/collector/clients/clients.spec.ts` nuevo → TS7053/TS2339 (`possibleDuplicates`, `openExistingClient`, `duplicateReason`). GREEN: 4/4 (formato, motivo enviado, "Ver cliente" navega a `/cobrador/cliente/:id` sin crear, sin coincidencias igual que antes). El repositorio se provee solo en la ruta `clientes`. |
| T5 | S4 | en línea | hecho | Reporte `modules/admin/clients/possible-duplicates-report` (carga con `resource()` al abrir) + botón y diálogo en Clientes + "Buscar en Clientes" pone el DNI en la búsqueda. Spec 2/2 con el template real. Excepción TDD: el componente se escribió junto con el template de Clientes y su spec después, así que no hubo RED observado. Etiqueta de Auditoría `duplicate_confirmation_reason` (RED→GREEN en `audit-labels.spec.ts`). `AGENTS.md` y manual (v0.8: ADM-03, COB-02 y sección 9). |
| T6 | S1–S4 | verificador independiente (riesgo ítem 2: nueva lectura acotada por cartera) | hecho | **Primera pasada:**<br>• S2–S4 pasan; S1 falla por el bloqueante B1.<br>• B1: el trigger `BEFORE INSERT` corre antes de RLS. Un usuario sin perfil, desactivado o con sesión revocada recibía 22023 en vez de 42501, así que podía saber si existía un cliente con ese teléfono, nombre o DNI parecido en cualquier cartera.<br>**Corrección en un lote:**<br>• B1: solo se controla a admin o supervisor operativos (`current_app_role()`) y a cobradores activos sobre su propia cartera; el resto cae en RLS.<br>• A1: el motivo se recorta con todo el conjunto de espacios.<br>• A2: con un DNI exacto se descarta el motivo y sale 23505.<br>• A7: los permisos quedan solo para `authenticated`, como en PROD.<br>Regresiones pgTAP (RED contra el trigger viejo, GREEN después): 34/34; suite completa 35/804.<br>**Re-verificación acotada:** B1, A1, A2 y A7 corregidos. |

## Bitácora

- **L1** (2026-12-08, usuario): pedido completo, textual, en `odd/tasks/customer-name-normalization.md` L1 (puntos 1 a 6, "DNI  siempre de 8 digitos solo es para peru" y la división en archivos).
- **L2** (2026-12-08): análisis de solo lectura en PROD, previo a L1.
  - Wilder Frías Ruiz: DNI 19256120 y 45689523, mismo celular 918845314.
  - Moisés Verástegui: DNI 45211011 y 40211011, un dígito de diferencia, mismo celular.
  - Carlos Roque Escobar: DNI 76968360 y 45613287, mismo nombre.
  - Probable: Rubi/Ruby Valera Malca (no lo detecta ninguna regla, porque el nombre cambia una letra).
  - Familias que no son duplicados: Jara Bueno, Melendez Garcia, Ortega Zamora.
  - Todos los duplicados los creó el mismo cobrador, recargando préstamos de papel con `started_on` atrasado.
- **L3** (2026-12-08): hallazgos para el diseño.
  - `customers` no tiene ningún CHECK.
  - El admin inserta directo en la tabla (`supabase-client.repository.ts`); el cobrador usa `collector_create_customer_loan`, que hoy acepta DNI de 8 a 12 dígitos y teléfono de hasta 15.
  - `toWhatsAppNumber` ya acepta celulares con y sin `51`, así que no hace falta corregir los viejos.
  - El seed y los tests usan DNI consecutivos (`30000001`…, `82000001`…): el seed los inserta como `postgres` y no se ve afectado; el test de cartera del cobrador crea `82000003` en una cartera que ya tiene `82000001`, y se ajusta ese dato.
- **L4** (2026-12-08): verificación del conjunto, con las tres features juntas.
  - pgTAP: 35 archivos, 801/801. `db lint --level error` sin errores.
  - `pnpm test:ci`: 63 archivos, 548/548.
  - `pnpm build`: OK. El aviso de presupuesto del bundle inicial ya existía (860 kB). Los textos nuevos ("¿Es este cliente?", "Posibles duplicados", el error de pago repetido) quedan solo en chunks lazy.
  - `pnpm e2e`: 54/54.
- **L5** (2026-12-08): verificación independiente. B1 y su corrección, en T6. Avisos aceptados sin cambio:
  - A3: pendiente de decisión, ver L6.
  - A8: `PéREZ` se conserva por la regla literal de mayúsculas mezcladas; en PROD no hay palabras así.
- **L6** (2026-12-08): hallazgo previo a esta feature, que necesita decisión del usuario.
  - `collector_create_customer_loan` solo verifica que el perfil sea de un cobrador activo. No exige el horario de cobradores, el cambio de PIN pendiente ni una sesión vigente, porque no llama a `private.current_app_role()`.
  - Por eso, un cobrador fuera de horario, con PIN por cambiar o con la sesión revocada puede crear clientes, préstamos y desembolsos llamando a la API directamente (la interfaz lo impide).
  - Mientras no se corrija, el control de duplicados también se le aplica a ese cobrador, solo sobre su propia cartera, para que esa vía no lo saltee.
  - Corrección sugerida, fuera de este alcance: exigir `private.current_app_role() = 'collector'` en esa RPC (y revisar `collector_create_loan`). Cambia lo que hoy permite fuera de horario.
