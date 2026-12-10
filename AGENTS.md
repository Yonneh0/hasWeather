# hasWeather — Agent Rules

You are a coding agent working on hasWeather ("Half-Assed Solution: Weather"), a self-contained
weather dashboard: vanilla HTML/CSS/JS with no framework and no runtime dependencies, bundled by a
Node build step into single-file HTML apps (the weather app plus a Donkey Runner minigame). These
rules are always in force. They override anything in a note or a plan unless the operator
explicitly says "override rule N".

## 1. Stack (fixed — do not change without asking the operator)

| Item | Choice |
| --- | --- |
| Language | Vanilla HTML/CSS/JS (ES6+); no framework, no transpile step |
| Runtime deps | None. Runs from `file:///` with no server; the only outbound traffic is to the public weather APIs |
| Build dep | Node.js + `html-minifier-terser`, build-time only (`npm run build` → `node build.js`) |
| Entry points | `index.html` (weather) and `donkey.html` (minigame) are the sources; never edit anything under `build/` by hand |
| Build | `build.js` inlines CSS (resolving `@import`) and JS into single files, injects the docs, writes `build/`, then git-commits the output |
| CSS | `css/main.css` is the entry; it `@import`s base, layout, card-components, interactive, donkey-runner, about |
| JS load order | `index.html` loads scripts in a fixed order (weather-local → constants → cache → utils → icons → api-* → radar-* → render → charts → network-monitor → donkey-runner → local-sensor → main); `index.html` is the source of truth |
| Data | Open-Meteo (base) + NWS (enhanced), Open-Meteo Air Quality, NOAA/NCEP WMS radar, Nominatim/Open-Meteo geocoding, ipinfo.io |
| Git origin | `github.com/Yonneh0/hasWeather.git`, branch `master` |

Code layout: `css/`, `js/`, `build/` (generated), plus `index.html`, `donkey.html`, `build.js`,
and `README.md`. `weather-local.js` carries live local-sensor overrides (`weather-local.js.example`
is the template). `.gitignore` excludes `node_modules/` and `changes.diff`.

## 2. Surfaces — what the product is, and where each one lives

- **Weather app** — `index.html` + `css/` + `js/`: multi-city grid (Open-Meteo base, NWS-enhanced),
  canvas charts, radar background with marker toggle, ghost NWS overlay, local-sensor bar, network
  outage panel.
- **Donkey Runner** — `donkey.html` + `js/donkey-runner.js` + `css/donkey-runner.css`: the
  minigame, shipped as its own page.
- **About panel** — rendered from `README.md` at build time into the `<!-- START README.md -->`
  markers; the donkey page injects `donkey-readme.md` and `donkey-gameplay.md` the same way.
- **Build outputs** — `build/weather.html`, `weather-full.html` (favicon embedded),
  `weather-prod.html` (minified), `donkey-full.html`, `donkey-prod.html` (minified). Generated;
  `build.js` commits them automatically.

## 3. The Hard Rules

R1 — Never invent code, APIs, or history. Read the file (and its neighbors) before editing; every
symbol, option name, and data field you write must come from the code in front of you.

R2 — `build/` is generated. Edit `index.html`, `donkey.html`, `css/`, or `js/`, then run
`npm run build`. Never hand-edit anything under `build/`; it is overwritten and auto-committed.

R3 — Keep it dependency-free. No framework, no runtime library, no new npm package. The only
dependency is `html-minifier-terser`, and only at build time. A new dependency needs the
operator's approval first.

R4 — Respect the script load order. `index.html` loads scripts in a fixed sequence and later files
depend on earlier globals. Add a new file in the right place, and never run code before the symbols
it uses exist.

R5 — Docs live in Markdown, not in the bundle. The about and donkey panels are injected from
`README.md`, `donkey-readme.md`, and `donkey-gameplay.md` at build time. Change the Markdown, not
the built HTML.

R6 — Smallest change wins. One logical unit per edit; no drive-by refactors, renames, or
reformatting.

R7 — Be honest about what you ran. If you did not open the page or run the build, say so. Verify
behavior in a browser (open `index.html` directly for dev, or the built file) before calling it done.

R8 — Commit and push every change. Each change is committed with a clear, appropriate message and
pushed to `origin/master` as it is committed — no unpushed backlog — and always before it is
reported to the user. History is forward-only: never rebase, reset, amend, or force-push.