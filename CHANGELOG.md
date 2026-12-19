# Changelog

## [0.3.0] - 2026-12-20

- Ajustes: hasta cuándo están bloqueadas unas acciones y cuándo vencen las Letras. Wealthfolio no
  guarda esas fechas.
- Estado financiero: las acciones bloqueadas salen en su propia tabla, y ya no dice que se pueden
  vender todas en bolsa.
- Estado financiero: las Letras salen por su vencimiento. Antes ponía como compra el día en que se
  pagaron, que no es el de las Letras que las han ido renovando.
- Un permiso menos: ya no hace falta `portfolio.getHolding`.

## [0.2.0] - 2026-12-20

- Resumen anual: los gastos de cada mes también por subcategoría, los ingresos de cada mes por
  origen, y todo el detalle con céntimos, en hojas horizontales.
- Resumen anual: lo que han dado las inversiones (dividendos, intereses y comisiones, en bruto y en
  neto, con el año anterior) y lo que se ha comprado y vendido.
- Resumen anual: el ahorro de cada mes, cuánto fue y volvió de las inversiones, y cuánto quedó en
  las cuentas.
- Los ingresos extraordinarios ya no llevan su propia tabla: salen en el mes que les toca.

## [0.1.0] - 2026-12-20

- Primera versión: estado financiero, resumen anual y evolución financiera en PDF.
- Extractos de movimientos de una o varias cuentas, con casillas para elegir tipos, categorías,
  subcategorías, beneficiarios y columnas, y filtros por texto e importe.
- Ajustes para marcar los ingresos extraordinarios y el grupo de cada cuenta.
