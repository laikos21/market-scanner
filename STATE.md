# Estado — MarketScanner 620

Objetivo: que el canal vuelva a mandar las alertas 620 diarias, con Weekly Focus intacto.

## Verificado el 2026-12-22
- [x] Causa: pausa global del 13/10/2026 13:10 ART (detalle en DECISIONS.md, D19).
- [x] Código de producción respaldado en `main` (59d15fe), idéntico al desplegado. 163 pruebas en verde.
- [x] 26 acciones reanudadas en D1 (revisión 7257).
- [x] Weekly Focus del 22/12 entregado después de reanudar.
- [x] Aviso diario mientras dure la pausa global: 166 pruebas en verde, desplegado (versión 4cf6e64a, DECISIONS.md D20). No se vio en producción porque no hay pausa activa.

## Pendiente
- [ ] NOT TESTED: primer ciclo con mercado abierto (23/12, 11:36 ART): clave de Alpaca vigente, precalentamiento de 26 acciones (3 por ciclo, unos 45 min) y primera señal 620 aceptada por Telegram.
- [!] Agu renueva la lista desde el panel (decisión tomada el 22/12). Lista preparada con datos de PULSE del 22/12: las 26 de mayor puntaje; incluye los 10 Leaders y los 5 Actionable del Weekly Focus.
  HNGE, PANW, S, RBRK, MRNA, ANET, FIGS, NAVN, NET, CACI, CSCO, FROG, ZS, FTNT, REGN, SHOP, ARGX, MOD, OKTA, SEZL, ABNB, CRWD, MPWR, PG, TLN, AMGN

## Datos útiles
- Volumen normal con los umbrales actuales (24/09 al 12/10): 6 a 11 alertas tempranas y 2 a 9 confirmaciones por día.
- Si Alpaca falla, el escáner manda un aviso de error en cada ciclo (cada 5 min). Se corta con "Pausar todas".
