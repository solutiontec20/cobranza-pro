# Propuesta: indicador «Por cobrar» en Analíticas

**Estado:** aprobada por el cliente el 3 de diciembre de 2026 (las siete decisiones de la sección 4); firmas pendientes

| Campo | Información |
|---|---|
| Organización cliente | ______________________________ |
| Fecha de la propuesta | 27 de noviembre de 2026 |
| Elaborado por | Equipo TI |
| Aprobado por | ______________________________ |
| Fecha de aprobación | ______________________________ |

## 1. Qué se propone

Hoy **Analíticas** dice cuánto **se cobró** en un período, pero no cuánto **debía cobrarse**. Proponemos agregar dos tarjetas que cambian con el período (Día, Semana, Mes, Año o Rango) y con el filtro de cobrador:

| Tarjeta nueva | Qué responde |
|---|---|
| **Por cobrar** | ¿Cuánto debía cobrarse en este período? |
| **Pendiente del período** | De eso que debía cobrarse, ¿cuánto falta todavía? |

Las cinco tarjetas actuales no cambian.

## 2. Cómo se vería

Ejemplo con **cifras ficticias**, período **Día**, todos los cobradores:

| Tarjeta | Valor | Cómo se interpreta |
|---|---:|---|
| Por cobrar | S/ 10,000.00 | Suma de las cuotas que vencen hoy |
| Cobrado de esas cuotas | S/ 8,100.00 | Se muestra como detalle de la tarjeta Pendiente |
| **Pendiente del período** | **S/ 1,900.00** | Lo que falta de las cuotas de hoy |
| Cobranza recibida *(ya existe)* | S/ 8,609.00 | Todo lo cobrado hoy, incluidos S/ 509 de atrasos o adelantos |

> **Por qué la cobranza (8,609) supera lo cobrado de las cuotas (8,100):** los cobradores también reciben pagos de cuotas atrasadas y adelantos. Por eso no mostramos un porcentaje de «cumplimiento» en esta versión: podría pasar de 100 % y confundir.

## 3. Cómo se calcula

| Dato | Fórmula |
|---|---|
| **Por cobrar** | Suma del valor de las cuotas cuya fecha de vencimiento cae dentro del período (ambos días incluidos) |
| **Cobrado de esas cuotas** | Pagos vigentes aplicados a esas cuotas, con fecha de pago hasta el último día del período |
| **Pendiente del período** | Por cobrar − Cobrado de esas cuotas (nunca menor a cero) |

- Es un **movimiento del período**, igual que las demás tarjetas, y no una foto del saldo de la cartera.
- Se usa la fecha de negocio de Perú (hora de Lima).
- Los **pagos anulados no cuentan**.
- Los domingos no vencen cuotas diarias.
- Para un período pasado, el pendiente queda **fijo**: refleja lo que faltaba al cierre de ese período, aunque después se cobre.

| Período | Qué cuotas se suman |
|---|---|
| Día | Las que vencen ese día |
| Semana | De lunes a domingo |
| Mes / Año | Del primer al último día del mes o del año |
| Rango | Las que vencen entre las dos fechas elegidas |

## 4. Decisiones que necesitamos aprobar

Marque **Acepta** o escriba el cambio deseado.

| N.° | Tema | Propuesta | Acepta |
|---:|---|---|:---:|
| 1 | Qué cuotas cuentan | Solo las que **vencen dentro del período**. Los atrasos de períodos anteriores no se suman al «Por cobrar», pero sí se cuentan si se pagan | ☑ |
| 2 | Préstamos ya pagados | **Sí cuentan** en períodos pasados: sus cuotas vencieron y eran esperadas | ☑ |
| 3 | Préstamos renovados | Se cuentan **solo hasta la fecha de la renovación**. Después, su saldo pasa al préstamo nuevo y volver a contarlo duplicaría la cifra | ☑ |
| 4 | Préstamos anulados | **No cuentan**: se revierte su desembolso y nunca debieron cobrarse | ☑ |
| 5 | Períodos con días futuros | Mostrar lo programado del período completo y, debajo, **cuánto de eso ya venció hasta hoy**. Ejemplo: en un mes en curso, el total del mes y lo vencido al día de hoy | ☑ |
| 6 | Cronograma editado | Se usa **el cronograma vigente**; las cuotas reemplazadas por una edición no cuentan | ☑ |
| 7 | Porcentaje de cumplimiento | **No incluirlo** en esta versión (ver nota de la sección 2) | ☑ |

> **Nota de implementación (decisión 3):** la fecha de la renovación es la fecha de inicio del préstamo nuevo, no la fecha en que se registró la renovación en el sistema. Así, una renovación registrada días después no duplica las cuotas de esos días.

## 5. Limitación conocida

**Las cuotas se asignan al cobrador que tiene hoy al cliente.** Los pagos, en cambio, quedan con el cobrador que los registró. Si una cartera se reasigna a otro cobrador, el **Por cobrar** histórico pasa a ese nuevo cobrador, aunque los pagos pasados sigan a nombre del anterior.

Es una limitación del modelo de datos actual. Conservar la asignación histórica exigiría guardar un historial de cambios de cartera, que no forma parte de esta propuesta.

| Aceptamos esta limitación | ☐ |
|---|:---:|

## 6. Alcance

| Incluye | No incluye |
|---|---|
| Dos tarjetas nuevas en Analíticas | Comparación con el período anterior |
| Columna «Por cobrar» en la tabla «Detalle del período» | Exportación a Excel o PDF |
| Funciona con todos los filtros: período y cobrador | Porcentaje de cumplimiento |
| Pruebas automáticas de los cálculos | Predicciones |
| Actualización del manual de usuario | Cambios en Dashboard o Control diario |

No se modifican datos existentes: el cambio solo agrega un cálculo de consulta. La cobranza recibida, los intereses y la utilidad conservan exactamente su valor actual.

El plazo se confirmará después de la aprobación.

## 7. Aprobación

| Nombre | Cargo | Fecha | Firma |
|---|---|---|---|
| | | | |

**Comentarios o cambios solicitados:**

______________________________________________________________________

______________________________________________________________________
