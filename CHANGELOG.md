# Changelog

## [0.8.0] - 2026-12-22

- Estado financiero: cada grupo frente a hace un año, cómo está repartido lo que tienes (también sin la
  vivienda habitual) y lo que vence cada mes de los próximos doce.
- Resumen anual: los gastos fijos y variables mes a mes, qué ha subido y qué ha bajado frente a la
  media de otros años, y los meses que se salen de lo normal con lo que los explica.
- Acciones: lo ganado y la rentabilidad de cada valor año a año, el dividendo sobre lo que costó, y el
  peso de cada valor y de cada sector al cierre de cada año.
- Previsión y ahorro de empresa: las aportaciones de cada año frente al límite que desgrava, y la
  rentabilidad de cada producto lado a lado.
- Viviendas y vehículos: cuánto ha subido o bajado cada bien cada año, el préstamo de cada uno con lo
  pagado y sus intereses, y lo que ha costado en total frente a lo que vale.
- No pide ningún permiso nuevo.

## [0.7.0] - 2026-12-22

- Evolución financiera, más completa: el patrimonio al final de cada mes, y aparte el dinero y las
  inversiones; lo aportado a cada inversión frente a lo que vale; de dónde viene el dinero cada año,
  con su media; los gastos fijos y variables y la parte de los ingresos que se lleva cada uno; la
  rentabilidad de las Letras y de la previsión, como la de las acciones; los meses de gasto que cubren
  las cuentas al cierre de cada año; y los préstamos, con lo pagado y sus intereses.
- No pide ningún permiso nuevo.

## [0.6.0] - 2026-12-22

- Resumen anual: se puede sacar el año entero o un solo mes, también el que está en curso. El de un
  mes lo compara con el mismo mes del año anterior y con un mes normal, la media de los 12 meses
  anteriores; trae un gráfico de esos meses, qué ha cambiado frente a la media, el gasto por
  categoría y subcategoría, adónde ha ido el ahorro, los mayores gastos, de dónde ha venido el dinero
  y las compras y ventas de inversiones.
- No pide ningún permiso nuevo.

## [0.5.0] - 2026-12-20

- Informe nuevo, «Acciones»: cuánto ha ganado cada valor desde el principio, sumando todas las cuentas
  por las que ha pasado, con sus dividendos, comisiones e impuestos, y una hoja de cada uno con su
  precio y tus compras. Se puede elegir qué valores salen, también los que ya vendiste.
- Informe nuevo, «Previsión y ahorro de empresa»: cuánto ha puesto la empresa, cuánto tú y cuánto ha
  ganado.
- Informe nuevo, «Viviendas y vehículos»: lo que valen frente a lo que costaron, y lo que cuesta cada
  uno cada año y al mes.
- Ajustes: qué gastos son de cada vivienda y vehículo, por categoría o por beneficiario, y quién pone
  cada aportación.
- Una cuenta con «ahorro empresa» o «ahorro grupo» en el nombre va al grupo Previsión mientras no
  elijas otro.
- El nombre de cada PDF empieza por la fecha en que se saca: «2026.12.20 Acciones».
- No pide ningún permiso nuevo.

## [0.4.3] - 2026-12-20

- Extractos: se pueden elegir los mismos periodos que en los análisis de Wealthfolio, desde «Último
  día» hasta «Todo el tiempo». Siguen los meses, los trimestres, el año pasado y las fechas a mano.

## [0.4.2] - 2026-12-20

- Ajustes: las nóminas ya no salen en la lista de ingresos que se pueden marcar como extraordinarios.

## [0.4.1] - 2026-12-20

- Ajustes: las fechas de las acciones bloqueadas y del vencimiento de las Letras ya se guardan. El
  botón no hacía nada dentro de Wealthfolio.

## [0.4.0] - 2026-12-20

- Estado financiero: la primera hoja dice qué tienes, cuándo puedes usarlo, cuántos meses de gasto
  cubren tus cuentas, por qué ha cambiado tu patrimonio en el año y qué fechas vienen. El detalle va
  en la segunda, con el sector y la ganancia de cada acción.
- Resumen anual: empieza por lo que ha cambiado en los gastos y adónde ha ido el ahorro. Separa los
  gastos fijos de los variables, los compara con la media de los tres años anteriores y enseña los
  diez mayores y los beneficiarios en los que más se ha ido.
- Resumen anual: avisa de los traspasos sin vincular, que Wealthfolio cuenta como gasto.
- Evolución financiera: de dónde viene el cambio de cada año (ahorro, inversiones, aportaciones de
  fuera, inmuebles y vehículo), qué parte de los ingresos se ha ahorrado, la rentabilidad de las
  acciones y el gasto de cada año por categoría.
- Ajustes: también se pueden marcar gastos extraordinarios, y elegir qué categorías son gastos fijos.
- Los años que empiezan a medias no entran en las medias ni en las comparaciones.
- No pide ningún permiso nuevo.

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
