# Informes para Wealthfolio

Add-on de [Wealthfolio](https://wealthfolio.app) que guarda en PDF, para imprimir o archivar, tres
informes y extractos de movimientos a tu medida. Solo lee: no cambia nada en Wealthfolio y no usa la
red.

Hecho para Wealthfolio 3.14.0 o superior y para datos en euros.

## Informes

| Informe                  | Qué lleva                                                                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Estado financiero**    | Qué tienes hoy y cuándo puedes usarlo, cuántos meses de gasto cubren tus cuentas, por qué ha cambiado tu patrimonio en el año y las próximas fechas; detrás, el detalle de cada cosa                         |
| **Resumen anual**        | En qué has gastado, qué ha cambiado frente al año anterior y a la media de tres, los gastos fijos y los variables, los mayores, adónde ha ido el ahorro y lo que han dado las inversiones; detrás, los meses |
| **Evolución financiera** | De dónde viene el cambio de tu patrimonio cada año, qué parte de los ingresos has ahorrado, cuánto han ganado las inversiones y en qué has gastado                                                           |

## Extractos

1. Marca las cuentas y elige el periodo. «Ver movimientos» los lee. Están los periodos de los análisis
   de Wealthfolio, que cuentan hacia atrás desde hoy («Último mes» empieza el mismo día del mes
   anterior), y los del calendario: este mes, mes pasado, trimestres y año pasado. También vale
   cualquier otra fecha.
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

- **Ingresos y gastos extraordinarios**: los que marques salen aparte, para que no tapen los de
  siempre ni el ahorro. La lista enseña los de 1.000 € o más de cada año, menos los ingresos con la
  categoría «Nómina».
- **Gastos fijos**: qué categorías son gastos que hay que pagar de todas formas. El resumen anual las
  separa de las demás.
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
- El cambio del patrimonio se reparte entre el ahorro, lo extraordinario, lo que han ganado las
  inversiones, las aportaciones de fuera, los inmuebles y el vehículo, y siempre suma el total. Las
  aportaciones de fuera son lo que entra en las inversiones y en la previsión sin pasar por tus
  cuentas, como lo que pone la empresa. En «Otras» queda lo que no es nada de eso: las cuentas que no
  están en el control de gastos, y los traspasos que salen un año y llegan al siguiente.
- A un inmueble o a un vehículo se le resta lo que quedaba por pagar del préstamo que tenga enlazado
  en Wealthfolio.
- Lo que han ganado las inversiones es lo que ha subido su valor menos lo que se ha puesto en ellas.
  La rentabilidad de las acciones divide eso entre lo que había de media en el año, contando la fecha
  de cada aportación.
- La vivienda habitual se reconoce por su nombre: tiene que llevar la palabra «habitual».
- Los meses de gasto cubiertos son el saldo de las cuentas entre el gasto medio de los últimos doce
  meses, sin los extraordinarios.
- Un año solo entra en las medias y en las comparaciones si hay gastos apuntados desde enero.
- Un traspaso que no está vinculado con el de la otra cuenta cuenta como gasto en Wealthfolio. El
  resumen anual avisa si hay alguno.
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
- `portfolio.getHistoricalValuations`: el saldo de cada cuenta en una fecha, y lo que se ha puesto en
  ella.
- `alternative-assets.getAll` y `quotes.getHistory`: inmuebles, vehículo y préstamos, con sus
  valoraciones pasadas.
- `spending.getReport` y `spending.getCategories`: ingresos y gastos por meses y categorías.
- `activities.search`: los movimientos, también los de las inversiones.
- `activities.getTransferPair`: saber qué traspasos son entre tus cuentas, y cuáles van a inversiones.
- `activities.searchCashActivities`: el beneficiario y la categoría de cada movimiento, y cuánto
  cuenta como gasto. Es la única función que los da.
- `files.openSaveDialog`: guardar el PDF donde elijas.

## Desarrollo

`pnpm install`, `pnpm test`, `pnpm type-check` y `pnpm bundle`, que deja el zip en `dist/`.
