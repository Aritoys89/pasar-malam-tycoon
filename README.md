# Pasar Malam — Night Market Tycoon

[![make.fun · best-tycoon-game-20261203-0400](https://make.fun/badge/best-tycoon-game-20261203-0400.svg)](https://make.fun/bounty/best-tycoon-game-20261203-0400?utm_source=github&utm_medium=readme&utm_campaign=best-tycoon-game-20261203-0400)
[![rank](https://make.fun/badge/best-tycoon-game-20261203-0400/Aritoys89/pasar-malam-tycoon/rank.svg)](https://make.fun/bounty/best-tycoon-game-20261203-0400?utm_source=github&utm_medium=readme&utm_campaign=best-tycoon-game-20261203-0400)
[![reward](https://make.fun/badge/best-tycoon-game-20261203-0400/Aritoys89/pasar-malam-tycoon/reward.svg)](https://make.fun/bounty/best-tycoon-game-20261203-0400?utm_source=github&utm_medium=readme&utm_campaign=best-tycoon-game-20261203-0400)

An original night-market tycoon game for [make.fun's best tycoon game bounty](https://make.fun/bounty/best-tycoon-game-20261203-0400), built in vanilla JavaScript and canvas 2D — no external assets at all: every stall is drawn in code and every sound is synthesised with WebAudio.

**You inherit one empty night-market lot and turn it into the brightest pasar malam in town before dawn, night after night.** A deep indigo night, warm amber string lights, and glowing stalls: build on 12 plots, serve the crowd streaming in from the gate, and watch the coins pop.

## The loop

- **Build phase** — click an empty plot (or press **B**) and pick a stall from the build menu. Money carries over between nights.
- **Night (~90 seconds)** — customers walk in from the gate, queue at your stalls, pay, and leave happy (or wander off sad if there is nothing to buy). The moon slides toward dawn on the progress bar.
- **Dawn profit screen** — per-stall earnings, nightly upkeep, total profit, 1–3 lanterns and a rank title from *Sleepy Lot* to *Lantern Legend*. Then the next night begins, with a bigger crowd.

## Stalls

| Stall | Cost | Earns / guest | Upkeep / night |
| --- | --- | --- | --- |
| Es Teh Cart | $25 | $2 | $1 |
| Sate Stall | $40 | $4 | $2 |
| Balloon Arch Games | $55 | $5 | $3 |
| Carousel | $110 | $7 | $6 |
| Ferris Wheel | $220 | $10 | $12 |

## Controls

- **Mouse** — click plots to build, buttons to act
- **B** — build menu · **Space** — start night / next night · **1–5** — quick build
- **C** — Crowd view (thought bubbles show what each guest wants) · **M** — mute

## Play

Open `game/index.html` in a desktop browser, or serve the folder (`node serve.ts`, then http://localhost:8080). No build step, no network requests at runtime, plays offline.

Deterministic screenshot mode: `?shot=1..4&seed=20261203` stages the four scenes (title, mid-night action, crowd view, dawn profit) and sets `window.__shotReady`. `?autotest=1` runs a scripted build → full night → profit → next night and reports in `window.__testDone`.
