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
- [x] A pedido de Agu se repusieron AMD, PLTR y META con su configuración original. Quedaron 28 activas, sin duplicados ni pausa, historial intacto (revisión 7281).
- [x] Límites: 28 o 29 entran (tope del escáner 120; en agosto hubo alertas de 69 acciones). Preparación: 10 ciclos, de 11:36 a 12:21 ART.
- [x] **Lista vigente**, pasada por Agu el 22/12 (revisión 7283, 19:15:44 ART): SPCX, S, PANW, ZETA, META, FTNT, PLTR, BB, RBRK, TEM, NTSK, AVGO, SPOT, GOOGL, SHOP, CSCO, APP, AMD, ANF.
  - 19 activas, sin duplicados ni pausa, MACD 9, ventana 6, historial intacto (496 eventos). Reemplaza a las listas de 26, 28 y 29, que Agu borró desde el panel a las 19:08:45.
  - Los 19 símbolos figuran en el directorio oficial de Nasdaq Trader del 22/12. SPCX es Space Exploration Technologies (SpaceX) y NTSK es Netskope.

## Pendiente
- [ ] Vigilado (chequeo del 23/12, 12:27 ART). NOT TESTED: primer ciclo con mercado abierto (23/12, 11:36 ART): clave de Alpaca vigente, precalentamiento de las 19 (7 ciclos, de 11:36 a 12:06) y primera señal 620 aceptada por Telegram.
- [ ] Vigilado (mismo chequeo). NOT TESTED: que cada una de las 19 reciba suficientes velas de Alpaca IEX.

## Datos útiles
- Volumen normal con los umbrales actuales (24/09 al 12/10): 6 a 11 alertas tempranas y 2 a 9 confirmaciones por día.
- Si Alpaca falla, el escáner manda un aviso de error en cada ciclo (cada 5 min). Se corta con "Pausar todas".

## Volver a la lista anterior (no usar salvo pedido de Agu)
Copia: `D:\Diagnostics\market-scanner\scanner_state-before-list-change-2026-12-22.json` (las 26 con su configuración).
Con el mercado cerrado, desde esta carpeta (reemplaza la lista actual entera y no toca el historial; restauración probada solo en una base local):

```powershell
npx wrangler d1 execute market-scanner-620 --remote --file "D:\Diagnostics\market-scanner\restore-26-setups-2026-12-22.sql"
```
