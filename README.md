# Karaoke Music per TV Samsung (modulo TizenBrew)

Musica da YouTube con testi sincronizzati, colorati parola per parola quando i tempi sono disponibili su LRCLIB.
Progetto non ufficiale, non affiliato a Google o YouTube.

## Installazione
1. Il modulo è pubblicato nel repository GitHub `UFO-CECH/tizen-karaoke`.
2. Sulla TV apri TizenBrew, vai nel gestore dei moduli e aggiungi un modulo GitHub: `UFO-CECH/tizen-karaoke`.
3. Torna alla schermata principale e apri **Karaoke Music**.

Se hai TizenTube come app autonoma ti serve anche TizenBrew: https://github.com/reisxd/TizenBrew/blob/main/docs/README.md

## Comandi
- Frecce e OK: navigazione. Indietro: torna all'elenco, la musica continua.
- Durante il brano, sinistra/destra: indietro/avanti di 10 s; tenendo premuto si va più veloci. Il salto parte da solo dopo mezzo secondo (OK: subito, Indietro: annulla).
- Su/giù mentre scorre il testo: scegli una frase; OK porta il brano in quel punto. OK senza selezione mostra i comandi.
- Base karaoke: cerca su YouTube una versione senza voce.
- Mostra video / Mostra testo: alterna il video e il testo.
- Ritarda / Anticipa testo: sposta il testo di 0,5 s; la correzione resta salvata per quel brano.
- Account: mostra YouTube per accedere con il telefono. Indietro o Play/Pausa riporta all'app.
- La pubblicità di YouTube viene tolta prima della riproduzione.

## Test
`npm test`
