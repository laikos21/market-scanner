# Estado — MarketScanner 620

Objetivo: que el canal vuelva a mandar las alertas 620 diarias, con Weekly Focus intacto.

## Verificado el 2026-12-22
- [x] Causa: pausa global del 13/10/2026 13:10 ART (detalle en DECISIONS.md, D19).
- [x] Código de producción respaldado en `main` (59d15fe), idéntico al desplegado. 163 pruebas en verde.
- [x] 26 acciones reanudadas en D1 (revisión 7257).

## Pendiente
- [ ] NOT TESTED: primer ciclo con mercado abierto (23/12, 11:36 ART): clave de Alpaca vigente, precalentamiento de 26 acciones (3 por ciclo, unos 45 min) y primera señal 620 aceptada por Telegram.
- [!] Decisión de Agu: si se avisa cuando la pausa global sigue activa (hoy la salud queda en verde).
- [!] Decisión de Agu: si se renueva la lista. Las 26 acciones se cargaron entre el 17/09 y el 05/10.

## Datos útiles
- Volumen normal con los umbrales actuales (24/09 al 12/10): 6 a 11 alertas tempranas y 2 a 9 confirmaciones por día.
- Si Alpaca falla, el escáner manda un aviso de error en cada ciclo (cada 5 min). Se corta con "Pausar todas".
