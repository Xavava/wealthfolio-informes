# Informes para Wealthfolio

> **In English:** a [Wealthfolio](https://wealthfolio.app) add-on that saves six reports and custom
> account statements as PDF files: financial state, yearly summary, evolution, shares, pensions, and
> houses and vehicles. It only reads, and does not use the network. The interface and the reports are
> only in Spanish, and only for data in euros.

Add-on de [Wealthfolio](https://wealthfolio.app) que guarda en PDF, para imprimir o archivar, seis
informes y extractos de movimientos a tu medida. Solo lee: no cambia nada en Wealthfolio y no usa la
red.

Hecho para Wealthfolio 3.14.0 o superior y para datos en euros.

![La primera hoja de cada informe](assets/informes.png)

<sub>Todas las imágenes son de datos inventados.</sub>

> **Alcance.** Está hecho en español, para cuentas en euros y para lo que se usa en España, como las
> Letras del Tesoro. No está previsto traducirlo ni adaptarlo a otros países o monedas. Los avisos de
> errores son útiles; si necesitas una adaptación, puedes hacer tu propia copia (fork): la licencia
> MIT lo permite.

Es un proyecto personal, sin relación con Wealthfolio. Las cifras son orientativas y dependen de lo
que tengas apuntado: no sirven como documento fiscal ni como consejo de inversión.

## Instalación

1. Descarga `wealthfolio-informes-addon-0.8.0.zip` de la página *Releases*.
2. En Wealthfolio, ve a **Ajustes → Complementos**, pulsa **Instalar desde archivo** y elige el zip.
3. Abre «Informes» en el menú y repasa la pestaña «Ajustes» antes de sacar el primero.

![La pantalla del add-on](assets/pantalla.png)

## Informes

| Informe                           | Qué lleva                                                                                                                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Estado financiero**             | Qué tienes hoy y cuándo puedes usarlo, cuántos meses de gasto cubren tus cuentas, por qué ha cambiado tu patrimonio en el año y las próximas fechas, con lo que vence cada mes; cada grupo frente a hace un año y cómo está repartido; detrás, el detalle de cada cosa |
| **Resumen anual**                 | En qué has gastado, qué ha cambiado frente al año anterior y a la media de tres, los gastos fijos y los variables, los mayores, adónde ha ido el ahorro y lo que han dado las inversiones; los fijos y variables mes a mes, qué ha subido y bajado frente a la media y los meses que se salen de lo normal; detrás, los meses. O un solo mes, frente al año anterior y a la media de 12 meses |
| **Evolución financiera**          | De dónde viene el cambio de tu patrimonio cada año, qué parte de los ingresos has ahorrado, cuánto han ganado las inversiones y en qué has gastado. Mes a mes, de dónde viene el dinero, gastos fijos, préstamos |
| **Acciones**                      | Cuánto ha ganado cada valor desde el principio, sumando todas las cuentas por las que ha pasado: subida, dividendos, ventas, comisiones e impuestos; año a año, lo ganado, la rentabilidad, el dividendo sobre lo que costó y el peso de cada valor y sector; detrás, una hoja de cada uno con su precio, tus compras y todos sus movimientos |
| **Previsión y ahorro de empresa** | Cuánto hay en tu plan de pensiones y en otros ahorros, cuánto ha puesto la empresa, cuánto tú y cuánto ha ganado cada año; las aportaciones frente al límite que desgrava y la rentabilidad de cada producto, lado a lado |
| **Viviendas y vehículos**         | Lo que valen frente a lo que costaron, y lo que cuesta cada uno cada año y al mes; año a año, cuánto ha subido o bajado cada uno y su préstamo; y lo que ha costado en total frente a lo que vale |

En «Acciones» salen los valores que tienes ahora. Con «Elegir otros» puedes quitar alguno o añadir los
que ya vendiste.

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

![Un extracto con beneficiario, categoría y subcategoría](assets/extracto.png)

<details>
<summary>La pantalla de los extractos</summary>

![Las casillas para elegir qué sale en un extracto](assets/extractos.png)

</details>

## Ajustes

- **Ingresos y gastos extraordinarios**: los que marques salen aparte, para que no tapen los de
  siempre ni el ahorro. La lista enseña los de 1.000 € o más de cada año, menos los ingresos con la
  categoría «Nómina».
- **Gastos fijos**: qué categorías son gastos que hay que pagar de todas formas. El resumen anual las
  separa de las demás.
- **Acciones bloqueadas y vencimiento de las Letras**: cuántas y hasta qué día, para que salgan en el
  estado financiero. Cuando llega el día se quitan solas, así que al renovar unas Letras hay que
  apuntar su nuevo vencimiento.
- **Gastos de cada vivienda y vehículo**: cuáles salen en su informe, por categoría o por
  beneficiario. Si un gasto encaja por los dos, cuenta el beneficiario. Cada categoría y cada
  beneficiario solo pueden ser de uno. Al principio, los habituales de una casa van a la vivienda
  habitual, o a la única que haya, y los de un coche al único vehículo.
- **Quién pone cada aportación**: la empresa, tú, o si el dinero ya estaba antes de empezar a
  apuntarlo. Al principio lo deduce del concepto: «promotor» y «empresa» son de la empresa,
  «inicial» es lo que ya había, y lo demás, tuyo. Las que se repiten con otra fecha o importe se
  contestan de una vez.
- **Grupo de cada cuenta**: en qué apartado va cada una (Cuentas, Acciones, Letras o Previsión). Al
  principio lo deduce del tipo de cuenta y de su nombre. Los informes de acciones y de previsión
  llevan las de su grupo.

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
  La rentabilidad de cada grupo (acciones, Letras y previsión) divide eso entre lo que había de media
  en el año, contando la fecha de cada aportación.
- Lo aportado a una inversión es lo que ha entrado en ella menos lo que ha salido, como lo cuenta
  Wealthfolio.
- Los gastos fijos son los de las categorías marcadas en los Ajustes.
- Lo pagado de un préstamo en un año es lo que bajó su deuda más los intereses. Los intereses solo se
  conocen en los préstamos que Wealthfolio calcula solo, con cuotas mensuales a interés fijo.
- La ganancia de una acción es lo que valen las que quedan menos lo que costaron, más lo ganado o
  perdido al vender, más los dividendos que han llegado, menos las comisiones e impuestos cobrados
  aparte. Al vender salen primero las más antiguas, sin importar en qué cuenta estén. Los cupones de
  un bono cuentan como dividendos.
- Los dividendos cobrados en acciones cuentan como dividendo y como coste. Una devolución de capital
  baja el coste. Un traspaso vinculado entre dos carteras no cambia nada; uno sin vincular cuenta como
  si las acciones llegaran de fuera o salieran, por lo que costaron.
- «Al año», en las acciones, es la tasa que iguala todo lo pagado y todo lo cobrado, contando la fecha
  de cada importe. En las viviendas y los vehículos es solo el cambio de valor.
- Los precios son los que tiene Wealthfolio. Los antiguos pueden venir ajustados por lo que la empresa
  ha repartido después, y por eso una compra de hace años puede quedar por encima de la línea.
- Si los movimientos de una acción no dan los títulos que Wealthfolio dice que hay, el informe avisa.
- Lo que ha ganado un producto de previsión es su valor menos lo que se ha puesto y más lo que se ha
  sacado. Su rentabilidad se calcula como la de las acciones en la evolución.
- Lo que cuesta una vivienda o un vehículo cuenta desde el día en que se compró, sin los gastos
  marcados como extraordinarios. «Al mes» es la media de los últimos doce meses.
- La vivienda habitual se reconoce por su nombre: tiene que llevar la palabra «habitual».
- Los meses de gasto cubiertos son el saldo de las cuentas entre el gasto medio de los últimos doce
  meses, sin los extraordinarios. En la evolución, entre el gasto medio de cada año.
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
- Lo que ha ganado una acción en un año es lo que subió o bajó más lo que pagó, menos comisiones e
  impuestos; los años suman la ganancia total. Su rentabilidad divide eso entre lo que valía al
  empezar el año más lo comprado, contando los días; no sale el año en que se compró la mayor parte.
  El dividendo sobre lo que costó es el bruto del año entre el coste de los títulos que quedaban.
- Un mes se sale de lo normal cuando se aleja más de un 30 % del gasto medio de un mes del año; un
  mes con menos días se compara con la parte que le toca.
- Los límites de las aportaciones son los de la reducción del IRPF desde 2022 (1.500 € y 8.500 € más
  con lo de la empresa). Cuentan los productos con «plan», «pensiones», «PPA», «PPSE», «EPSV» o
  «mutualidad» en el nombre. Es una referencia: no calcula la declaración.
- Lo que ha costado en total un bien es su precio, más sus gastos desde la compra y los intereses de
  sus préstamos. Si los gastos no llegan hasta la compra, el informe lo dice.

## Permisos

Todos son para leer, salvo el de guardar el PDF, que abre siempre la ventana de «Guardar como».

- `accounts.getAll`: saber qué cuentas tienes.
- `portfolio.getHoldings`: tus acciones, tus Letras y tus productos de previsión.
- `portfolio.getHistoricalValuations`: el saldo de cada cuenta en una fecha, y lo que se ha puesto en
  ella.
- `alternative-assets.getAll`: inmuebles, vehículos y préstamos.
- `quotes.getHistory`: sus valoraciones pasadas, y el precio de cada acción y de cada plan de
  pensiones.
- `spending.getReport` y `spending.getCategories`: ingresos y gastos por meses y categorías.
- `activities.search`: los movimientos, también los de las inversiones.
- `activities.getTransferPair`: saber qué traspasos son entre tus cuentas, y cuáles van a inversiones.
  También los de acciones de una cartera a otra.
- `activities.searchCashActivities`: el beneficiario y la categoría de cada movimiento, y cuánto
  cuenta como gasto. Es la única función que los da.
- `files.openSaveDialog`: guardar el PDF donde elijas.

## Desarrollo

`pnpm install`, `pnpm test`, `pnpm type-check` y `pnpm bundle`, que deja el zip en `dist/`.

## Licencia

[MIT](LICENSE)
