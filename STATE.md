# Estado — MarketScanner 620

Objetivo: que el canal vuelva a mandar las alertas 620 diarias, con Weekly Focus intacto.

## Verificado el 2026-12-22
- [x] Causa: pausa global del 13/10/2026 13:10 ART (detalle en DECISIONS.md, D19).
- [x] Código de producción respaldado en `main` (59d15fe), idéntico al desplegado. 163 pruebas en verde.
- [x] 26 acciones reanudadas en D1 (revisión 7257).
- [x] Weekly Focus del 22/12 entregado después de reanudar.
- [x] Aviso diario mientras dure la pausa global: 166 pruebas en verde, desplegado (versión 4cf6e64a, DECISIONS.md D20). No se vio en producción porque no hay pausa activa.
- [x] Lista renovada a pedido de Agu (revisión 7279): 26 activas, MACD 9, ventana 6, historial intacto (496 eventos). Criterio: las 26 de mayor puntaje PULSE del 22/12.
  - Siguen: RBRK, MRNA, ANET, FROG, CRWD.
  - Entraron: HNGE, PANW, S, FIGS, NAVN, NET, CACI, CSCO, ZS, FTNT, REGN, SHOP, ARGX, MOD, OKTA, SEZL, ABNB, MPWR, PG, TLN, AMGN.
  - Salieron: INTC, AAPL, AMD, BE, DUOL, HOOD, HPE, MRVL, PLTR, BKNG, NOW, DELL, TEAM, ALAB, QCOM, TWLO, CRDO, META, NBIS, NVDA, TEM.
- [x] A pedido de Agu se repusieron AMD, PLTR y META con su configuración original. Lista actual: 28 activas, sin duplicados ni pausa, historial intacto (revisión 7281).
- [x] Límites: 28 o 29 entran (tope del escáner 120; en agosto hubo alertas de 69 acciones). Preparación: 10 ciclos, de 11:36 a 12:21 ART.

## Pendiente
- [!] Decisión de Agu: MRNA. Iba a seguir, pero la sacaron de la lista el 22/12 a las 19:07:38 ART, después del cambio y no desde esta sesión. No se repuso; con ella serían 29. Su configuración está en la copia de abajo.
- [ ] NOT TESTED: primer ciclo con mercado abierto (23/12, 11:36 ART): clave de Alpaca vigente, precalentamiento de 28 acciones (3 por ciclo, 10 ciclos) y primera señal 620 aceptada por Telegram.
- [ ] NOT TESTED: que las acciones nuevas menos operadas reciban suficientes velas de Alpaca IEX (mismo chequeo del 23/12, 12:27 ART).

## Datos útiles
- Volumen normal con los umbrales actuales (24/09 al 12/10): 6 a 11 alertas tempranas y 2 a 9 confirmaciones por día.
- Si Alpaca falla, el escáner manda un aviso de error en cada ciclo (cada 5 min). Se corta con "Pausar todas".

## Volver a la lista anterior
Copia: `D:\Diagnostics\market-scanner\scanner_state-before-list-change-2026-12-22.json` (las 26 con su configuración).
Con el mercado cerrado, desde esta carpeta (reemplaza la lista actual entera y no toca el historial; restauración probada solo en una base local):

```powershell
npx wrangler d1 execute market-scanner-620 --remote --file "D:\Diagnostics\market-scanner\restore-26-setups-2026-12-22.sql"
```
