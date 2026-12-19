# Informes para Wealthfolio

Add-on de [Wealthfolio](https://wealthfolio.app) que guarda en PDF, para imprimir o archivar, tres
informes y extractos de movimientos a tu medida. Solo lee: no cambia nada en Wealthfolio y no usa la
red.

Hecho para Wealthfolio 3.14.0 o superior y para datos en euros.

## Informes

| Informe                  | Qué lleva                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Estado financiero**    | Lo que tienes y lo que debes hoy, con el detalle de cuentas, acciones, Letras, previsión y bienes, y lo que cambia en el año                       |
| **Resumen anual**        | Ingresos, gastos y ahorro de un año, por meses y subcategorías, comparados con el anterior hasta la misma fecha, y lo que han dado las inversiones |
| **Evolución financiera** | El patrimonio al cierre de cada año, por grupos, y los ingresos, gastos y ahorro de todos ellos                                                    |

## Extractos

1. Marca las cuentas y elige el periodo. «Ver movimientos» los lee.
2. Elige qué sale, con casillas: tipos de movimiento, categorías y subcategorías, y beneficiarios.
   También por texto (concepto, nota, beneficiario…) y por importe.
3. Elige las columnas. Se recuerdan para la próxima vez. Las que se queden vacías no salen, y si no
   caben la hoja se pone en horizontal.
4. Con varias cuentas, cada una en sus hojas con su saldo, o todas juntas por fecha.

Si filtras, el extracto dice qué filtros lleva y cuánto suman los movimientos que no enseña, así que
el saldo inicial y el final siempre cuadran. Una cuenta sin nada que mostrar no ocupa una hoja: sale
nombrada en la primera.

Los números de tarjeta y de cuenta que vienen en el texto del banco salen tapados, menos las cuatro
últimas cifras.

## Ajustes

- **Ingresos extraordinarios**: los que marques salen aparte, para que no tapen los habituales ni el
  ahorro de cada mes.
- **Acciones bloqueadas y vencimiento de las Letras**: cuántas y hasta qué día, para que salgan en el
  estado financiero. Cuando llega el día se quitan solas, así que al renovar unas Letras hay que
  apuntar su nuevo vencimiento.
- **Grupo de cada cuenta**: en qué apartado va cada una (Cuentas, Acciones, Letras o Previsión). Al
  principio lo deduce del tipo de cuenta y de su nombre.

Se guardan en el propio add-on.

## De dónde salen las cifras

- El beneficiario y la categoría solo existen en las cuentas incluidas en el control de gastos de
  Wealthfolio. En las demás esas columnas quedan vacías.
- Los ingresos y gastos son los del informe de gastos de Wealthfolio, con sus mismas cuentas.
- Lo que dan las inversiones (dividendos, intereses de Letras y de seguros de ahorro) no está en esos
  ingresos ni en el ahorro, porque Wealthfolio solo cuenta ahí las cuentas del control de gastos. El
  resumen anual lo pone en su propio apartado, ya descontadas las comisiones y los impuestos. No
  calcula lo ganado o perdido al vender.
- «Queda en las cuentas» es el ahorro, menos lo llevado a inversiones y más lo que ha vuelto. Es el
  neto del informe de gastos de Wealthfolio. Puede no coincidir con lo que cambia el saldo si hay
  movimientos que ese informe no cuenta, como un abono sin más detalle o un préstamo.
- Wealthfolio no guarda hasta cuándo están bloqueadas unas acciones ni cuándo vencen las Letras: salen
  de los Ajustes. Las Letras que no tienen ninguna salen como «Sin fecha apuntada».
- Las cuentas archivadas no salen, porque Wealthfolio no se las enseña a los add-ons.
- El saldo de las tarjetas es la suma de sus movimientos.
- Lo que quedaba por pagar de un préstamo en el pasado se calcula con su cuota y su interés, sin
  amortizaciones anticipadas. El de hoy es el de Wealthfolio.
- Los movimientos con fecha futura no salen.

## Permisos

Todos son para leer, salvo el de guardar el PDF, que abre siempre la ventana de «Guardar como».

- `accounts.getAll`: saber qué cuentas tienes.
- `portfolio.getHoldings`: tus acciones, tus Letras y tus productos de previsión.
- `portfolio.getHistoricalValuations`: el saldo de cada cuenta en una fecha.
- `alternative-assets.getAll` y `quotes.getHistory`: inmuebles, vehículo y préstamos, con sus
  valoraciones pasadas.
- `spending.getReport` y `spending.getCategories`: ingresos y gastos por meses y categorías.
- `activities.search`: los movimientos, también los de las inversiones.
- `activities.getTransferPair`: saber qué traspasos son entre tus cuentas, y cuáles van a inversiones.
- `activities.searchCashActivities`: el beneficiario y la categoría de cada movimiento. Es la única
  función que los da.
- `files.openSaveDialog`: guardar el PDF donde elijas.

## Desarrollo

`pnpm install`, `pnpm test`, `pnpm type-check` y `pnpm bundle`, que deja el zip en `dist/`.
