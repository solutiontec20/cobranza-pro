# Estado de cuenta en PDF, imagen y WhatsApp

Objetivo: que administradores, supervisores y cobradores entreguen al deudor su estado de cuenta (cronograma de pagos e historial de pagos recibidos) como PDF o imagen, y abran el chat de WhatsApp del cliente cuando tiene un celular válido, sin copiar y pegar texto largo. Rama: `ray`. Estrategia de entrega: commits a cargo del usuario; los cambios quedan sin stage. Ejecutores de pruebas: Vitest con `pnpm test:ci --include <archivo>` y Playwright con `pnpm e2e`. Estado: implementado y verificado automáticamente (L8-L11); falta la prueba manual en Android con WhatsApp y en iPhone (T7).

## Especificaciones

1. **S1 — Pedido.** "mi idea es que podamos tener opcion de descargar foto o tener una opcion de descarhar en PDF y un boton de whsp para compartir directamente si es que tiene el numero si no no", "pero que incluya el cronograma de pagos como tambien el historial de pagos recibidor lo que vamos a mandar". Motivo: "si fuera una cuota de 100 seria demeasiados largo" para copiar y pegar.
2. **S2 — Una sola fuente de datos.** Una función pura `buildLoanStatement(detail, issuedAt)` arma el modelo del estado de cuenta. El texto, el PDF y la imagen se generan desde ese modelo, así que muestran las mismas cifras. El contenido es el que ya está aprobado en el manual (GEN-04):
   - incluye cliente (nombre y DNI), datos del préstamo, resumen (total pagado, saldo pendiente, cuotas pagadas), cronograma completo e historial de pagos con fecha, monto y medio;
   - excluye teléfono, dirección, notas internas, nombre del cobrador y pagos anulados.

   El texto actual no cambia: `loan-statement.spec.ts` debe pasar sin modificar ninguna aserción.
3. **S3 — PDF.** A4 vertical, generado con `jspdf` y `jspdf-autotable`, que ya están en el proyecto, importados de forma dinámica como en `DailyControlExportService`.
   - Contenido: encabezado blanco con el logo de Progreso (quipu y nombre) a la izquierda, "Estado de cuenta del préstamo" y la fecha y hora de emisión en Lima a la derecha, y una línea azul debajo (L12); luego cliente, préstamo y resumen.
   - Tabla de cronograma: N.°, Vencimiento, Monto, Pagado, Saldo, Estado. Pasa a la página siguiente sola y repite el encabezado de la tabla.
   - Tabla de pagos: N.°, Fecha y hora, Monto, Medio.
   - Pie: "Página X de Y".
   - Archivo: `estado-de-cuenta_<DNI>_<fecha>.pdf`.
4. **S4 — Imagen.** PNG de 1080 px de ancho, dibujado con la API Canvas 2D del navegador, sin dependencias nuevas. Usa siempre el tema claro, aunque la app esté en modo oscuro, y tiene las mismas secciones que el PDF, incluido el mismo encabezado blanco con el logo (L12).
   - Si el préstamo tiene hasta 40 cuotas, la imagen muestra el cronograma completo. Eso cubre todos los préstamos activos de DEV (L3).
   - Con más de 40 cuotas, se aplica la propuesta D2.
   - El alto nunca supera los 15.000 px, por el límite de área de canvas de Safari en iOS (L4).
   - Archivo: `estado-de-cuenta_<DNI>_<fecha>.png`.
5. **S5 — WhatsApp.** El botón aparece solo si el teléfono del cliente se puede normalizar a un celular peruano. Regla:
   - se quitan los caracteres que no son dígitos;
   - `9XXXXXXXX` (9 dígitos) pasa a `519XXXXXXXX`;
   - `519XXXXXXXX` se deja igual;
   - cualquier otro valor, o la ausencia de teléfono, oculta el botón.

   El botón abre `https://wa.me/519XXXXXXXX?text=<mensaje>` en una pestaña nueva y muestra el número antes de abrirlo, para que quien envía lo confirme. El mensaje es corto y se genera desde el modelo de S2: saludo con el nombre del cliente, saldo pendiente, cuotas pagadas sobre el total, monto vencido si existe y la próxima cuota. El enlace `wa.me` no puede adjuntar archivos (L4). Por decisión D1 se ofrecen las dos vías: este botón para abrir el chat con el mensaje, y "Compartir PDF/imagen" (S6) para enviar el archivo.
6. **S6 — Compartir y descargar archivos.**
   - En dispositivos donde `navigator.canShare({ files })` acepta el PDF o el PNG, "Compartir PDF" y "Compartir imagen" abren el menú nativo para compartir (WhatsApp, correo, etc.).
   - Donde no se puede, solo se ofrecen "Descargar PDF" y "Descargar imagen".
   - `share()` solo funciona inmediatamente después del toque (activación transitoria, L4). Por eso los módulos de PDF se precargan cuando el bloque entra en pantalla, y el archivo se genera y se guarda en memoria antes de llamar a `share()`.
   - Si el navegador rechaza con `NotAllowedError`, el archivo queda listo y un aviso pide volver a tocar el botón.
7. **S7 — Opciones de texto existentes (propuesta D3).** "Compartir" texto, "Enviar archivo .txt", "Descargar .txt" y "Copiar texto" se conservan dentro de "Más opciones", un botón que despliega las opciones debajo (`aria-expanded`). No es un menú flotante; ver L10. Las acciones principales pasan a ser PDF, imagen y WhatsApp.
8. **S8 — Interfaz y accesibilidad.**
   - El mismo componente `app-loan-statement-actions` se usa en el detalle del préstamo del administrador y supervisor y en la ficha del cliente del cobrador.
   - Diseño pensado primero para celular. Botones con texto visible e ícono decorativo (`aria-hidden`).
   - Mientras se genera un archivo, el botón queda deshabilitado con `aria-busy`. Los resultados y errores se informan con un toast.
   - El bloque se oculta en préstamos anulados, como hoy.
   - Debe cumplir WCAG AA y pasar AXE.
9. **S9 — Sin cambios en el backend.** No hay migraciones, RPC ni permisos nuevos. Los datos ya vienen en el `LoanDetail` que carga la pantalla, que ya respeta RLS por cobrador. Los archivos se generan en el navegador y no se suben a ningún servidor.
10. **S10 — Verificación.** Tests de Vitest para:
    - el modelo y el texto (sin cambios);
    - la normalización del teléfono y la URL de WhatsApp;
    - el mensaje corto;
    - el armado de la imagen, calculado como función pura porque jsdom no tiene canvas;
    - que el PDF de 100 cuotas tenga más de una página;
    - el servicio, con `navigator.share` y `canShare` simulados.

    Un e2e de Playwright, con las respuestas de Supabase simuladas, cubre:
    - la descarga `.pdf`, que debe empezar con `%PDF`;
    - la descarga `.png`;
    - el enlace `wa.me/51…` con teléfono válido;
    - que el botón no aparezca sin teléfono.

    Además: `pnpm build` sin superar los presupuestos actuales y una prueba manual en Android y en iPhone.

## Decisiones abiertas

- **D1 — Cómo llega el archivo a WhatsApp (resuelta: A + B, L6).** WhatsApp no permite abrir el chat de un número y adjuntar un archivo con la misma acción (L4). Se evaluaron estas alternativas:
  - **A — Chat directo + adjuntar.** El botón "WhatsApp" abre el chat del cliente con el mensaje corto; quien envía adjunta el PDF o la imagen que descargó. Usa el número sin buscar el contacto, pero son dos pasos.
  - **B — Menú de compartir.** "Compartir PDF/imagen" abre el menú del celular, se elige WhatsApp y luego se busca el contacto. El archivo llega en un solo flujo, pero no usa el número guardado y no funciona en todas las computadoras.
  - **A + B (recomendada).** Mostrar ambas opciones: el botón de WhatsApp cuando hay número y "Compartir" cuando el dispositivo lo admite.
- **D2 — Imagen con más de 40 cuotas (propuesta).** La imagen muestra resumen, cuotas vencidas, las próximas 10 cuotas y los últimos 10 pagos, con la nota "Cronograma completo en el PDF". Hoy no hay préstamos activos con más de 30 cuotas (L3).
- **D3 — Opciones de texto (propuesta).** Conservarlas en "Más opciones" (S7) en lugar de quitarlas, para no romper un flujo que ya está en el manual.

## Diseño técnico

| Archivo | Cambio |
| --- | --- |
| `src/app/core/calculations/loan-statement.ts` | Nuevo modelo `LoanStatement` y función `buildLoanStatement`. `buildLoanStatementText` pasa a usar el modelo. `loanStatementFileName` acepta la extensión, con `txt` por defecto. |
| `src/app/core/calculations/whatsapp.ts` (nuevo) | `toWhatsAppNumber(phone)`, `whatsAppChatUrl(number, text)` y `buildLoanStatementWhatsAppMessage(statement)`. Son funciones puras. |
| `src/app/core/calculations/loan-statement-image-layout.ts` (nuevo) | Calcula de forma pura las secciones, filas, posiciones y alto de la imagen, y aplica el tope de D2. |
| `src/app/core/services/loan-statement-pdf.ts` (nuevo) | `renderLoanStatementPdf(statement): Promise<Blob>` con `import('jspdf')` e `import('jspdf-autotable')`. |
| `src/app/core/services/loan-statement-image.ts` (nuevo) | `renderLoanStatementImage(layout): Promise<Blob>`. Dibuja en un `<canvas>` y exporta con `toBlob('image/png')`. |
| `src/app/core/services/loan-statement-share.service.ts` | `canShareFile(type)`, `pdfFile()`, `imageFile()`, `shareFile(file)` y `downloadFile(file)`. Reutiliza la descarga por `Blob` que ya existe. |
| `src/app/shared/ui/loan-statement-actions/loan-statement-actions.ts` | Botones PDF, imagen y WhatsApp, menú "Más opciones", precarga y archivos en memoria. |
| `docs/entrega/02_MANUAL_DE_USUARIO.md` | Actualizar GEN-04 (opciones, contenido y limitación de WhatsApp) y la tabla de versiones. |
| `e2e/loans/loan-statement.spec.ts` (nuevo) | Recorrido de S10 con las respuestas de Supabase simuladas. |

Notas de diseño:

- **Canvas en lugar de capturar el DOM.** Capturar el HTML (`html2canvas`, `html-to-image`) suma una dependencia y solo copiaría lo que está en pantalla: la tabla está paginada de 10 en 10 y puede estar en modo oscuro. Dibujar en el canvas a partir del modelo da siempre el mismo resultado.
- **Tamaño del bundle.** `jspdf` ya se carga de forma diferida en Control diario. Con importación dinámica, el bundle inicial no crece; el cobrador descarga ese código solo cuando usa el PDF.
- **Fechas y montos.** Las fechas se forman con `formatEsDate` y `toIsoDateLima` (hora de Lima) y los montos con `Intl.NumberFormat('es-PE', PEN)`, igual que el texto actual. Nunca con `new Date().toISOString()` para fechas de negocio.
- **Fuente del PDF.** Se usa Helvetica, que incluye tildes y la ñ; el PDF de Control diario ya imprime "Página".
- **Privacidad.** Un número equivocado manda el estado de cuenta a otra persona. Por eso el botón muestra el número antes de abrir el chat y el mensaje lleva solo el resumen.

## Tareas

- [x] **T1** — S2: modelo `buildLoanStatement` y refactor del texto. RED: tests del modelo. Prueba de que no hay regresión: `loan-statement.spec.ts` pasa sin cambios. Ruta: en línea. Evidencia: L8.
- [x] **T2** — S5: normalización del teléfono, URL `wa.me` y mensaje corto, con sus tests. Ruta: en línea. Evidencia: L8.
- [x] **T3** — S3, S6: PDF y su test de paginación. Ruta: en línea. Evidencia: L8.
- [x] **T4** — S4, S6: armado de la imagen (función pura con tests) y su dibujo en canvas. Ruta: en línea. Evidencia: L8, L11.
- [x] **T5** — S6-S8: acciones en el componente compartido, "Más opciones", precarga y accesibilidad. Ruta: en línea. Evidencia: L10, L11.
- [x] **T6** — S10: e2e y manual GEN-04. Ruta: en línea. Evidencia: L11.
- [ ] **T7** — S10: verificación final. Automática hecha (L11): `pnpm test:ci`, `pnpm build` y el e2e. Pendiente: prueba manual en Android con WhatsApp y en iPhone, a cargo del usuario.

Entrega sugerida en tres commits, de unas 300-400 líneas cada uno: A (T1, T2 y el botón de WhatsApp), B (T3) y C (T4, T5 y T6).

Riesgo: ninguno de los ítems de alto riesgo. No toca datos guardados, autenticación, contratos de backend ni despliegue. El único código compartido que cambia es el generador de texto, y sus tests actuales protegen su salida.

## Bitácora

- **L1 — 2026-12-04 (usuario):** "Bien ahora aqui en el modulo de prestamos tenemos obciones de copiar en texto plano para pasar por whap al cliente ya que aveces el deudor pregunta por como va sus cuotas entonces necesitamos darle el seguieniento y lo que propone el cobrador es que pdoamos copiar y pegar pero eso es muy propenso a errores ya que si fuera una cuota de 100 seria demeasiados largo asi que mi idea es que podamos tener opcion de descargar foto o tener una opcion de descarhar en PDF y un boton de whsp para compartir directamente si es que tiene el numero si no no , pero que incluya el cronograma de pagos como tambien el historial de pagos recibidor lo que vamos a mandar ayudame con eso primero dame el detalle tecnico ya sabes usando gentle AI y usando ODD en español".
- **L2 — 2026-12-04 (evidencia, código):** el estado de cuenta en texto ya existe desde el commit `e35fe55` (2026-11-26):
  - `core/calculations/loan-statement.ts`, con tests en `loan-statement.spec.ts`;
  - `core/services/loan-statement-share.service.ts`, que comparte, copia y descarga `.txt`;
  - `shared/ui/loan-statement-actions`, usado en `modules/admin/loans/loan-detail` y en `modules/collector/client-detail`;
  - el manual lo documenta en GEN-04.

  `LoanDetailClient.phone` ya llega en el detalle (`supabase-loan.repository.ts`). `customers.phone` es `text` sin restricción de formato. La base admite hasta 32.767 cuotas por préstamo.
- **L3 — 2026-12-04 (evidencia, DEV en solo lectura por MCP, solo agregados):**
  - Préstamos activos: de 2 a 30 cuotas, promedio 22,7, ninguno con más de 30; 199 diarios y 36 semanales. Máximo de 12 pagos registrados por préstamo.
  - Teléfonos de 243 clientes: 213 con 9 dígitos que empiezan con 9, 28 con prefijo `51`, 1 vacío y 1 con otro formato. La regla de S5 cubre 241 de 243.
- **L4 — 2026-12-04 (restricciones verificadas):**
  - Según la ayuda de WhatsApp (https://faq.whatsapp.com/5913398998672934), "clic para chatear" usa `https://wa.me/<número>?text=<texto>`, con el número en formato internacional sin `+`, ceros, paréntesis ni guiones. Solo precarga texto; no adjunta archivos.
  - Según MDN (https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share), `navigator.share` puede compartir PDF y PNG, pero la disponibilidad depende del dispositivo y hay que consultar `navigator.canShare()`. Requiere activación transitoria y no permite elegir el contacto.
  - Safari en iOS no dibuja un canvas de más de 16.777.216 píxeles de área (https://pqina.nl/blog/canvas-area-exceeds-the-maximum-limit/); con 1080 px de ancho, el alto máximo es de unos 15.500 px.
- **L5 — 2026-12-04 (preferencia del usuario):** los documentos ODD se escriben en español.
- **L6 — 2026-12-04 (usuario, respuesta del formulario sobre D1):** eligió "A + B: chat directo con mensaje y también menú de compartir (recomendada)". El botón de WhatsApp (S5) y "Compartir PDF/imagen" (S6) conviven. D2 y D3 quedan como propuestas por defecto mientras el usuario no indique otra cosa.
- **L7 — 2026-12-04 (usuario):** "Aplica los cambios lo que me preocupa es que si esta bien que hagamos eso del lado del cliente y si no hara que se haga lento la app ?". Autoriza la implementación con D2 y D3 por defecto.
- **L8 — 2026-12-04 (evidencia, T1-T4):** RED observado primero: no existían `buildLoanStatement`, `buildLoanStatementWhatsAppMessage`, `whatsapp.ts`, `loan-statement-image-layout.ts`, `loan-statement-pdf.ts`, `createFile`, ni `loanStatementFileName` con extensión. GREEN: 41 tests en 5 archivos. Los tests originales del texto (`loan-statement.spec.ts`) y del servicio (`loan-statement-share.service.spec.ts`) pasan sin cambiar ninguna aserción; solo se agregaron casos. Cobertura: el PDF de 100 cuotas tiene más de una página y no contiene teléfono ni cobrador; la imagen con más de 40 cuotas pasa a la vista resumida (D2) y nunca supera el área de canvas de iOS.
- **L9 — 2026-12-04 (respuesta a la preocupación de L7, medido):** generar en el navegador es lo adecuado:
  - No hay backend nuevo, los archivos no se suben a ningún servidor y los datos ya están en la pantalla, protegidos por RLS.
  - El PDF solo usa datos que el usuario ya puede ver.

  Se midió con dos copias del mismo árbol, con y sin este cambio, compiladas desde cero y con `.gitignore`. La primera medición contra el árbol vivo no servía: otra sesión estaba modificando el control de acceso en paralelo y la copia sin `.gitignore` hacía que Tailwind escaneara `dist/`.
  - Bundle inicial: 852,12 → 852,15 kB (+30 bytes de CSS).
  - Chunks de las pantallas de detalle: sin cambio (66,59 y 62,98 kB).
  - El código nuevo vive en chunks diferidos: componente y servicio, de 3,0 a 5,2 kB gzip; armado del PDF, 1,8 kB gzip; dibujo de la imagen, 2,4 kB gzip.
  - `jspdf` (113 kB transferidos) ya existía para Control diario y solo se descarga al generar un PDF. En celulares que pueden compartir archivos se precarga en tiempo ocioso (`requestIdleCallback`).
  - Tiempos en el e2e (360 px, servidor de desarrollo): PDF de 24 cuotas en 151 ms incluida la primera carga de jsPDF; imagen en 101 ms.
- **L10 — 2026-12-04 (decisión de implementación):** la primera versión de "Más opciones" usaba el menú flotante de PrimeNG (`MenuModule`). Este importa `RouterModule`, lo que activó código del router (view transitions, precarga, `forChild`) que comparte archivo con `main` y sumaba unos 4 kB al bundle inicial. Se reemplazó por un botón que despliega las opciones debajo (`aria-expanded` + `aria-controls`), sin dependencias; el JS inicial volvió a ser idéntico.
- **L11 — 2026-12-04 (verificación):**
  - `e2e/loans/loan-statement.spec.ts`, 2/2: descarga `.pdf` que empieza con `%PDF`, descarga `.png` con la firma PNG, enlace `wa.me/51987654321` con mensaje sin datos privados, "Más opciones" con `aria-expanded`, y sin botón de WhatsApp para un teléfono fijo.
  - `pnpm test:ci`: 48 archivos, 390 tests.
  - `pnpm build`: OK; persisten las advertencias de presupuesto que ya existían.
  - Prettier sin diferencias en los archivos del cambio.
  - `AGENTS.md` no se actualizó porque otra sesión lo está editando.
- **L12 — 2026-12-06 (usuario y cambio de S3/S4):** "aqui cuando descargamos la imagen y el PDF no deberia ir el logo y asi como mas profesional ?". Antes, ninguno llevaba logo: el PDF tenía el título en azul y "Progreso - Emitido…" como texto, y la imagen una franja azul. Entre "fondo blanco con línea azul" y "mantener la franja azul con el logo en blanco", el usuario eligió el fondo blanco. Implementación: `core/calculations/brand-mark.ts` (`quipuMark`) describe el isotipo claro de `public/cobranzapro-quipu-isotipo-claro.svg` como rectángulos y círculos; el PDF los dibuja con `roundedRect`/`rect`/`circle` de jsPDF y la imagen con nuevas operaciones `circle` y `rect` con radio, con fallback a esquinas rectas si el navegador no tiene `roundRect`, como Safari anterior a la 16. Ventajas: no carga el SVG, no hace pedidos de red, el PDF queda vectorial y el bundle no cambia. A la izquierda el logo y "Progreso"; a la derecha el título y "Emitido …" ("Progreso" ya no se repite en esa línea); debajo, una línea azul. El resto del contenido no cambia. RED observado: la imagen no compilaba porque no existía la operación `circle`; el PDF no contenía `(Progreso) Tj`. GREEN: tests nuevos en `loan-statement-image-layout.spec.ts` (4 nudos en el encabezado, "Progreso", título y fecha alineados a la derecha, sin franja de ancho completo) y en `loan-statement-pdf.spec.ts` (texto "Progreso" y rellenos de los nudos `0.15 0.39 0.92 rg` y `0.02 0.59 0.41 rg`; jsPDF escribe los rellenos con dos decimales). Verificación: `pnpm test:ci` 51 archivos, 448 tests; `pnpm build` OK; e2e `loan-statement.spec.ts` 2/2; vista previa del PDF (pdf.js) y de la imagen (canvas nativo) revisada visualmente.
