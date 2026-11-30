# CLAUDE.md — day30

Questa cartella contiene il programma day30 per OPPD 2026.

## Contesto

- Repository: `oppd2026` (cartella root `D:\xampp\htdocs\oppd2026`)
- Ogni giorno/programma vive nella propria sottocartella (`day1`, `day2`, ..., `day29`, `day30`, ...) e deve restare autonomo.

## Obiettivo del programma

"Tilt Happens": flipper 3D (three.js) con 3 mondi che cambiano ogni 100.000 punti: Neon City (città cyberpunk), Volcano (sotto un vulcano), Frost Peak (neve).
2 flipper inferiori + 2 superiori, 3 pop bumper, 2 slingshot, drop target O-P-P-D (moltiplicatore del bonus), 2 saucer (LOCK e MYSTERY), top lane con lane change e skill shot, orbite con combo, inlane/outlane.
Lock 2 palle → multiball con jackpot; oggetti mobili sporadici: distruttibili (drone/roccia/cristallo), sfera verde (multiball / add-a-ball), sfera rossa (penalità).
Penalità (15–20 s): flipper invertiti, palla in overdrive (più veloce), flipper "rogue" rosso che insegue la palla e la spinge verso le outlane.
Nudge con tilt meter, ball save, extra ball, bonus a fine palla, high score in localStorage.

## Stack e struttura

HTML, JavaScript e CSS puri, script classici (non moduli): deve funzionare anche da `file://`. Nessuna risorsa esterna.
Per tutti i file, usare sempre la sottocartella relativa al giorno corrente.

- `lib/three.min.js`: three.js r149 (build UMD classica).
- `js/layout.js`: geometria del tavolo in unità-tavolo (x a destra, y verso l'alto del tavolo, raggio palla 0.5).
- `js/physics.js`: fisica 2D a sub-step fissi (1/600 s): segmenti-capsula, cerchi, flipper in movimento, palla-palla.
- `js/game.js`: regole, punteggi, modalità, penalità, movers, livelli. `js/view.js`: scena del tavolo, lampade, particelle, camera.
- `js/envs.js`: i tre ambienti e i temi luce. `js/post.js`: HDR + bloom + ACES. `js/audio.js`: SFX sintetizzati + musica di sottofondo da `muzik/level1-3.mp3` (un brano per livello, in loop, con dissolvenza).
- Il display a matrice di punti è disegnato da `main.js` in `V.dmdCanvas` e mostrato come texture sul backbox; `assets/logo.png` è usato solo dal titolo HTML.
- Rendering: riflessi planari del piano (camera specchiata, layer 1 = oggetti riflessi), SSAO sul solo tavolo (layer 2 = pass di profondità), vetro con meteo per mondo (gocce/cenere/brina), luci dinamiche da lampade e flash, transizione a dissolvenza tra i mondi (post.js). Menu GRAPHICS (titolo e pausa) con preset Low/Medium/High/Ultra salvati in localStorage (tilthappens.quality).
- Debug: `index.html?level=N` (1–3) parte direttamente nel mondo N; `window.TH_DEBUG` espone game e view.

## Comandi

- Avvio: aprire `index.html` nel browser (o `http://localhost/oppd2026/day30/` con XAMPP).
- Tasti di gioco (non più mostrati nel titolo): flipper Z / Shift sx / ← e / / Shift dx / →; lancio Spazio / ↓ (tieni e rilascia); nudge ↑ / X; P pausa, M musica, N tutto l'audio.
- Screenshot headless: `node tools/shot.js out.png [secondi] [js|@file.js] [w] [h]`.

## Convenzioni

- Tutti i testi ed i commenti nel codice in Inglese
- Mantenere il codice semplice e coerente con lo stile dei file esistenti.
- Non aggiungere dipendenze senza motivo.
- Le animazioni principali non vanno disattivate con `prefers-reduced-motion`: sul PC dell'utente le animazioni di Windows sono spente e il browser segnala "reduce".
- Aggiornare questo file quando cambiano obiettivo, stack o comandi.
