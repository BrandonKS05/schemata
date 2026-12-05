# Schemata visual direction: "Drafting table"

The drawing is a sheet of paper on a drafting desk. The sheet is the only raised object in the window. Everything else (the camera, notes, inspector, simulation, ask bar) is laid flat on the desk, with alignment, spacing and hairline rules instead of cards. One accent, cobalt drafting ink, marks three things only: the primary action, the selection and the live state.

Files (in `docs/design/`; the fonts are in `public/fonts/`): `mockup.html` (open it with `?theme=dark`, `?theme=light` and `&state=chat`), `shot-*.png`, and `public/fonts/` (the two woff2 files and their OFL texts). `work/` holds the build, contrast and screenshot scripts (`node build.js && node shoot.js`; `node contrast.js` prints every ratio below).

---

## 1. Tokens

All tokens are custom properties on `:root`. Dark mode goes in `@media (prefers-color-scheme: dark) { :root { … } }` and in the existing `.theme-dark` block. Camera surfaces stay dark in both themes, as they are today.

### 1.1 Colour

| Token | Light | Dark | Role |
|---|---|---|---|
| `--desk` | `#E3E6E0` | `#1F2523` | Window background; columns sit directly on it. Grey-green, like drafting-board vinyl |
| `--raised` | `#F2F4EF` | `#29302D` | Inputs, menus, dialogs, ask bar |
| `--sunk` | `#D8DCD5` | `#181D1B` | Table head band, quiet-button hover |
| `--rule` | `#C9CEC6` | `#343C38` | Hairlines between regions (decorative) |
| `--rule-strong` | `#727D75` | `#6F7A74` | Control borders (≥3:1, WCAG 1.4.11) |
| `--ink` | `#1B2420` | `#E4E9E4` | Text |
| `--ink-2` | `#4A5550` | `#A3AEA8` | Secondary text, labels, units |
| `--accent` | `#2C47B8` | `#93A8FF` | Primary fill, selection, live lamp, focus ring |
| `--accent-hover` | `#233A9A` | `#AFBEFF` | Primary hover |
| `--on-accent` | `#FFFFFF` | `#0F1A45` | Text on the primary button |
| `--accent-wash` | `rgba(44,71,184,.10)` | `rgba(147,168,255,.12)` | Selection halo, Simulate-on background, ask-bar focus |
| `--sel-row` | `#D5DBEF` | `#2B3550` | Selected row in the sim table |
| `--warn-text` | `#7A500E` | `#E8B45A` | Warnings (same meaning as today's `#8A5A12` / `--warn`) |
| `--danger` | `#A63E29` | `#F08A74` | Delete and errors |
| `--ok` | `#2F6B33` | `#8CC88A` | Success tick in the status line |
| `--paper` | `#FFFFFF` | `#E9ECE6` | The sheet. In dark it is dimmed paper, not inverted. Exports stay white |
| `--grid-minor` / `--grid-major` | `#E4EDF5` / `#C9DCEB` | `#DAE2E6` / `#C3D2DD` | Non-photo-blue grid, 20 / 100 schematic units |
| `--paper-ink` / `--paper-ink-2` | `#24211E` / `#514941` | same | = `schematic.js` INK and the label colours |
| `--accent-ink` | `#2C47B8` | `#2C47B8` | Selection on the sheet (the sheet is light in both themes) |
| `--v-neg` / `--v-zero` / `--v-pos` | `#D94A3D` / `#8A8580` / `#2E9E52` | same | Wire voltage scale, unchanged from `voltColor()` |
| `--v-*-text` | `#B23A2E` / `#625E59` / `#1F6E39` | same | **New.** For the on-sheet voltage labels (`.sim-v`). The stroke colours are 2.9–3.7:1 as text |

### 1.2 Contrast (WCAG 2.x, computed in node: `work/contrast.js`)

Text is 4.5:1 or better everywhere. Control borders are 3:1 or better.

| Pair | Light | Dark |
|---|---|---|
| ink / desk, raised, sunk, sel-row | 12.62, 14.37, 11.45, 11.52 | 12.67, 10.98, 13.88, 9.88 |
| ink-2 / desk, raised, sunk, sel-row | 6.16, 7.01, 5.59, 5.62 | 6.81, 5.90, 7.46, 5.31 |
| accent (as text) / desk, raised, sunk, sel-row | 6.17, 7.02, 5.60, 5.63 | 6.89, 5.97, 7.55, 5.37 |
| warn-text / desk, raised, sunk, sel-row | 5.59, 6.36, 5.07, 5.10 | 8.24, 7.14, 9.03, 6.43 |
| danger / desk, raised, sunk, sel-row | 4.98, 5.67, 4.52, 4.55 | 6.38, 5.53, 6.98, 4.97 |
| on-accent / accent, accent-hover | 7.78, 9.80 | 7.40, 9.28 |
| desk on ink (pressed segment) | 12.62 | 12.67 |
| paper-ink / paper | 16.01 | 13.43 |
| paper-ink-2 / paper | 8.83 | 7.40 |
| accent-ink / paper | 7.78 | 6.52 |
| v-pos-text, v-zero-text, v-neg-text / paper | 6.27, 6.43, 5.94 | 5.26, 5.39, 4.98 |
| rule-strong / desk, raised (non-text) | 3.40, 3.87 | 3.50, 3.03 |
| ok tick / desk (non-text) | 5.09 | 7.98 |

On the sheet, the existing amber hover ring (`#A8701A`) is 4.20 light and 3.52 dark. It is a non-text mark, so 3:1 is enough.

### 1.3 Type

- **UI:** Atkinson Hyperlegible Next, variable 200–800, from the Braille Institute. Its letterforms are made to be told apart (I/l/1, O/0, rn/m), which matters when students read part values, and it has more character than a system sans.
- **Values:** Atkinson Hyperlegible Mono, variable 200–800. It has a slashed zero and pairs with the UI face. Use it for the sim table, inspector inputs and readouts, the ID, the title-block facts, on-sheet voltage tags, `kbd` and the LaTeX/SPICE code areas.
- Licence: SIL OFL 1.1 for both, with no Reserved Font Name. Source: `github.com/google/fonts/tree/main/ofl/atkinsonhyperlegiblenext` and `…/atkinsonhyperlegiblemono`; the licence texts are in `fonts/`.
- **A patch is required.** Neither upstream font maps U+00B5 MICRO SIGN, which `Simulate.format()` emits, or U+2126 OHM SIGN. The bundled woff2 files add cmap entries that point these to the existing μ (U+03BC) and Ω (U+03A9) glyphs (fontTools; OFL allows it, and there is no RFN). Size: 48 KB + 26 KB.
- Ship as `public/fonts/*.woff2` with `@font-face { font-display: swap }`. Fallbacks: `-apple-system, "Segoe UI", sans-serif` and `ui-monospace, "SF Mono", Menlo`.
- Schematic SVG text stays Helvetica, so exports look the same everywhere. Only the on-screen voltage tags use the mono face.

| Step | Size / line height | Weight | Use |
|---|---|---|---|
| `--fs-22` | 22 / 1 (mono) | 700 | Inspector part ref (`R1`) |
| `--fs-18` | 18 / 1.3 | 700 | Dialog titles |
| `--fs-15` | 15 / 1.3 | 700 | Brand, title-block title, readout values (mono 600) |
| `--fs-13` | 13 / 1.45 (body), 1.55 (prose) | 400 / 600 buttons / 700 section heads | Body, buttons, table cells |
| `--fs-12` | 12 / 1.4 | 400 | Labels, status line, secondary |
| `--fs-11` | 11 / 1.3 | 400–500 | Table head, title-block field names, kbd, units under readouts |

Rules: sentence case everywhere, with no uppercase tracked labels (this drops today's `.set-h`, `.hud`, `.insp-role`, `.desc-k` and `.msg .chg` caps). Prose is at most 72ch, rail notes 34ch. Use `font-variant-numeric: tabular-nums` where UI-face digits must line up.

### 1.4 Space, radii, borders, shadows

- Space: `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24, `--s6` 32, `--s7` 48. Gutters are 24 at ≥1280 and 16 below.
- Radii, set by role: `--r-sheet` 2 (paper, kbd, table), `--r-input` 4, `--r-btn` 6, `--r-float` 10 (menus, dialogs), `--r-pill` 999 (lamps only). Today's single `--radius: 12px` goes away.
- Borders: 1px only. `--rule` separates regions; `--rule-strong` outlines controls. Regions never get both a border and a background.
- Shadows: only two, and only on things that float above the desk. `--shadow-sheet` is used by the sheet alone. `--shadow-float` is for the menu, dialogs and the Recent list. Panels have no shadow.
- Focus: `box-shadow: 0 0 0 2px var(--desk), 0 0 0 4px var(--accent)` on `:focus-visible` for every control. The halo is offset so it shows on fills too.

---

## 2. Components

**Buttons.** All are 30px high (26px for `.sm`), with a 6px radius and 13px/500 text.
- *Primary* (`.btn.primary`): accent fill, `--on-accent` text, weight 600. **There is one per screen.** On the editing screen it is Save PNG; in dialogs it is the confirm action (Copy LaTeX, Save).
- *Secondary* (`.btn`): transparent, `--rule-strong` border, `--ink` text. Hover fills `--raised`. Used for Export, Back to live, Add, Send.
- *Quiet* (`.btn.quiet`): no border, `--ink-2`, with a `--sunk` hover. Used for Recent, Undo edits, Start over, Rotate, Delete and Refresh. A disabled quiet button is shown at 50% and keeps its label.
- *Danger* is a colour, not a fill: `.btn.quiet.danger` uses `--danger` text.
- *Split* (`.split`): Save PNG (primary) joined to Export ▾ (secondary). They are one object, which says "this is how you get it out".
- *Toggle with lamp* (Simulate, `aria-pressed`): an 8px lamp, hollow when off. When on, the lamp is filled with accent and the border and text are accent on `--accent-wash`. The lamp also marks the camera state: a filled accent lamp means live, `--ink-2` means frozen.

**Command bar** (`header.topbar`, 48px). From left: brand, then (below 1280px) the camera chip, a flexible gap, the history group (quiet), a hairline, Simulate, the Save/Export split and Settings. There is a single toolbar; the result card's header row is gone.

**Columns.** These are not panels. The rail (248px), the centre (fluid) and the instruments (320px) sit on `--desk`, divided by a 1px `--rule`. Sections inside a column are divided by a `--rule` under each one. A section head is 13/700 in sentence case, with an optional `--ink-2` aside on the right.

**The sheet** (`.paper`). Uses `--paper`, `--r-sheet` and `--shadow-sheet`, and fills the centre column's height.
- The grid is drawn **inside the SVG** as a `<pattern>` (20 and 100 units, `vector-effect: non-scaling-stroke`). It lines up with the parts. The SVG uses `width/height: 100%; preserveAspectRatio="xMidYMid meet"` and a large grid rect, so the grid fills the letterbox. Exports omit the grid layer.
- Selection: `--accent-ink` strokes, plus the part's `rect.hit` filled with `--accent-wash` and a 1.2px dashed accent outline.
- Simulate: wires use `voltColor()` (unchanged). Voltage tags use the `--v-*-text` colours with a `--paper` halo stroke. Current dots use `--accent-ink` at 70% opacity, 4px, `0 28` dash. They are accent because they are the live state; today's amber `#f2b233` clashed with the warning meaning.
- The **title strip** runs along the sheet's foot and never sits over the drawing. It holds the title (`#title`) in a wide first cell, then Parts, Wires, Read and Sheet as small field-name/value cells divided by `--grid-major` hairlines. Long titles end in an ellipsis, and the full title is in `title=""`.

**Inspector** (`#inspector`).
- The header line has the ref in mono 22/700, the kind in `--ink-2`, and the quiet Rotate `R` and Delete buttons on the right.
- Below it is a two-column field grid (52px labels): Type (select), ID and Value. ID and Value use mono inputs.
- When simulating, a three-cell readout follows: Across, Through and Power, in mono 15/600 with `--ink-2` units.
- `#popUnsure` becomes a `--warn-wash` line with `--warn-text` above the fields.
- When nothing is selected, the column shows a single line: "Click a part to change it."

**Sim table** (`#simTable`).
- The header row is a `--sunk` band in 11/500 `--ink-2`.
- The Part cell is left-aligned, 700, in the UI face. The values are right-aligned mono, with the unit in its own `--ink-2` span (`<u>`, min-width 2.2em), so the digits line up. Use U+2212 for minus.
- Rows are 32px with a `--rule` under each. The selected part's row gets `--sel-row` and a 3px accent inset on the left.
- `tr.hot` uses `--warn-text`. `tr.sim-note` spans all columns in `--ink-2` (`--warn-text` when hot).
- Above the table: the legend is a 6px red→grey→green ramp, labelled −Vmax / +Vmax, with a tick at 0. `#simControls` switches are segmented Open/Closed controls; the pressed segment is inverted (`--ink` fill).
- `#simWarn` items use `--warn-text` with a ⚠ and the existing `.vh` "warning". `#simAssumeBox` is a `<details>` in `--ink-2`.

**Inputs and selects.** 28px high, 4px radius, `--raised` fill, `--rule-strong` border, 13px. Focus shows the accent ring. Selects use `appearance: none` with an `--ink-2` caret drawn as an SVG background (one per theme).

**Ask bar and chat** (`#askbar`, `#chatLog`).
- The ask bar is 40px, `--raised`, with a speech icon, a placeholder in `--ink-2` and a secondary Send with ↵. On focus-within, the border turns accent and gets a 3px wash.
- The chat is a **transcript, not bubbles**. Each turn is a two-column grid: a 56px "You"/"Claude" label in `--ink-2`, then the text. The user's text is 600; answers are 400, at most 72ch, with numbers in tabular figures.
- A change made by a request appears as an accent line under the answer: "Changed R1 to 470 Ω".
- The log has a max height of 232px and pushes the sheet up rather than covering it.

**Menus and dialogs.**
- Use `--raised`, `--r-float`, `--shadow-float` and a 1px `--rule` border. Dialog padding is 24px. The title is 18/700, with a quiet ✕ on the right.
- Actions sit at the bottom right: one primary, the rest secondary or quiet. Status text (`#latexStatus`) is on the left.
- Code areas are mono 12.5/1.55 on `--desk` inside the dialog. `::backdrop` is `rgba(desk-dark, .5)`.
- Export menu items keep the bold name and the small `--ink-2` description. Hover fills with `--accent-wash`.

**Status line** (replaces `#toast`). The 28px footer has `role="status"` and `aria-live="polite"`.
- Left: a ✓ in `--ok`, ! in `--warn-text` or × in `--danger`, then the message and a relative time.
- Right: the key hints that move out of `.editbar-hint` (R rotate, ⌫ delete, S simulate, Space back to live), shown as `kbd`.
- Messages stay until the next one. They never float and never cover content.
- An error that needs an action keeps the existing `#errorBox`, restyled as a `--warn-wash`/`--danger` line above the sheet.

**Camera.**
- *Frozen or live, ≥1280:* the rail shows a 4:3 thumbnail (radius 4). Under it is the lamp with the state and its age, and Back to live (secondary). Live gets an accent lamp and the shutter.
- *No camera (web):* the thumbnail is replaced by one line of `--ink-2` text ("Desk View only works in the Schemata desktop app.") with no black box.
- *Below 1280:* the rail is removed and the camera becomes a chip in the command bar: a 32×24 thumbnail, the lamp, the state, and Back to live.
- *Scan phase:* unchanged. The camera is full-window, on `.theme-dark`.

**Motion.**
- Only three things move: the current dots while simulating, the live lamp (one 1.6s opacity breath while live) and the menu caret rotation.
- Transitions are 120ms ease-out for colour, and nothing slides.
- `prefers-reduced-motion: reduce` stops the dots, holds the lamp steady and removes every transition. The scan/trace hand-off already has its own reduced path; keep it.

---

## 3. Layout grid and breakpoints

```
≥1280   ┌ bar 48: brand ………………………… Recent Undo Start-over │ ◉Simulate [Save PNG|Export▾] ⚙ ┐
        │ rail 248 │ editbar 48                               │ inspector         │
        │ camera   │ ┌ sheet (grid) ─────────────────────────┐ │ ───────────────── │
        │ notes    │ │                                       │ │ DC operating point│
        │          │ ├ title strip ──────────────────────────┤ │ table             │
        │          │ ask bar 40 (+ chat log ≤232)             │ 320               │
        └ status line 28: ✓ message  time ……………………………… key hints ┘
1024–1279  rail removed → camera chip in the bar; history buttons icon-only (with aria-label/title);
           instruments 288; title strip keeps Title, Read and Sheet; gutters 16
≤800       one column: bar wraps, history → "⋯" menu; sheet (min-height 56vw); inspector; sim; ask bar;
           status line without key hints; the page scrolls instead of the columns
```
- `main` uses `display: grid; grid-template-columns: var(--rail-w) minmax(0,1fr) var(--inst-w)`. The body has `grid-template-rows: var(--bar-h) 1fr var(--status-h)` and `height: 100dvh`. The rail and the instruments scroll by themselves; the sheet never scrolls the page.
- Everything is left-aligned. Numbers are right-aligned in tables only.
- The mac traffic lights still use `--chrome-left` on the bar.

---

## 4. What changes vs today (mapped to `public/index.html` / `style.css`)

| Today | Becomes |
|---|---|
| `:root` palette (`--cream`, `--brown`, `--espresso`, `--card-cream`, `--panel`, `--panel2`, `--line`, `--line2`, `--text`, `--muted`, `--accent*`, `--radius`) | §1 tokens. Keep the old names as aliases for one phase (`--panel: var(--desk)`, `--line: var(--rule)`, `--text: var(--ink)`, `--muted: var(--ink-2)` and so on), then remove them |
| `html, body { font: 14px/1.45 -apple-system… }`, `.mono`, every `ui-monospace` literal | `--font-ui` / `--font-mono`, 13px base; `@font-face` from `public/fonts/` |
| `meta[name=theme-color]` `#EDE5D9` / `#1E1914`, favicon fill `#EDE5D9` / stroke `#85674C` | `#E3E6E0` / `#1F2523`; mark in `#2C47B8` |
| `.panel` (card: bg, border, 12px radius) on `section.camera` and `#resultCard` | No card: transparent, with a column rule (`border-right/left: 1px solid var(--rule)`) |
| `main` 11fr/10fr grid; `main.phase-locked` 26fr/74fr | 3-column grid (§3). `phase-locked` maps to it; `phase-scan` and `phase-trace` are unchanged apart from tokens |
| `.result-h` (`#title`, `#meta`, `.tools`) | `.tools` moves into `header.topbar` (DOM move). `#title`/`#meta` move into the sheet's title strip (`.titleblock`, new) |
| `#recentBtn`, `#clearBtn`, `#undoBtn` `.btn.small` | `.btn.quiet` with icons; icon-only from 1024 to 1279; in a "⋯" menu at ≤800 |
| `#simBtn` (`aria-pressed` turned brown) | `.btn.toggle-btn` with `.lamp`; on = accent wash |
| `#exportMenu`/`#exportBtn` + `#pngBtn.primary` | `.split`: `#pngBtn` primary + `#exportBtn` secondary joined; `.menu-list` uses `--shadow-float`, `--r-float` |
| `.editbar` (panel2 strip), `.editbar-hint` | Transparent 48px strip above the sheet; the hint moves to the status line |
| `.paper-wrap` padding + `.paper { background:#fff; border-radius:8px; max-height:64vh }` | `.paper` *is* the sheet: `--paper`, `--shadow-sheet`, fills the column (no max-height). Grid pattern inside the SVG |
| `.paper g.comp.sel …` `--accent-ink: #78583e` | `--accent-ink: #2C47B8` + `rect.hit` wash and dashed outline |
| `.paper .sim-flow { stroke:#f2b233 }`, `.sim-v { stroke:#fff }` | Accent dots; `.sim-v` stroke `var(--paper)`, fill from the new `--v-*-text` (app.js: add a `voltTextColor()` next to `voltColor()`) |
| `section.camera .viewfinder` (4:3, `#110E0B`) when frozen/locked | Rail thumbnail at ≥1280; command-bar chip below. `.vf-msg` with no camera becomes one line, no black box. `.controls .help` hidden after the first read |
| `#frozenControls` / `#retakeBtn` | Status lamp + secondary Back to live under the thumbnail |
| `#descBox` (`.desc`, under the chat) | Moves to the rail as "Notes"; `.desc-k` caps labels become sentence case |
| `#inspector` (`.inspector` flex row, `.insp-tools label`) | Right column, top: `.insp-head` + `.fields` grid + `.readout` (new, fed from the sim result) |
| `.insp-role`, `.desc-k`, `.set-h`, `.msg .chg`, `.setup-t` (uppercase mono) | Sentence-case 12–13px labels |
| `#simPanel` (`.sim` boxed in panel2) | Right column, under the inspector; no box. `.sim-legend` → ramp; `#simControls` → segmented; `.sim-table` per §2; the hard-coded `#8A5A12`/`#f2b233` → `--warn-text` |
| `#chat` `.msg.user` (brown bubble) / `.msg.ai` | `.turn` transcript rows; `.askbar` per §2 |
| `.toast` (fixed, centred, over content) | `footer.status#toast` in the body grid; `toast.js` writes there and stops hiding it |
| `.error#errorBox` | Same markup, restyled as a line above the sheet |
| `.sheet-card`, `.latex-dialog`, `.recent-dialog`, `.card-h`, `.card-b` | `--raised`, `--r-float`, `--shadow-float`, 24px padding, 18/700 title |
| `:focus-visible { outline: 2px solid var(--accent-light) }` | Two-ring `box-shadow` focus (§1.4) |
| `.theme-dark` block (camera) | Gets the dark token values from §1.1 so camera chrome matches the app |

---

## 5. Implementation plan (each phase ships on its own)

**Phase 1: Tokens and fonts.** This phase only re-colours and re-types the app.
- Add `public/fonts/` (the two patched woff2 files and the OFL texts) and the `@font-face` rules.
- Replace the `:root`, dark and `.theme-dark` blocks with §1, keeping the old names as aliases.
- Swap the hard-coded colours (`#8A5A12`, `#f2b233`, `#fff` paper, `#2B2119` pp-card, toast espresso).
- Update theme-color and the favicon.

*Done when:*
- no brown, cream or espresso hex remains in `style.css` or `index.html`;
- `npm test` passes;
- a node test computes every §1.2 pair from the token values and asserts ≥4.5 (≥3 for borders);
- the micro sign renders in Atkinson Mono: a headless check that `document.fonts.check('12px "Atkinson Mono"', 'µ')` is true;
- no network requests for fonts.

**Phase 2: One command bar.**
- Move `.result-h .tools` into `header.topbar`.
- Restyle the buttons: primary, secondary, quiet, the Save/Export split and the Simulate lamp toggle.
- Add the focus ring.

*Done when:*
- the editing screen has exactly one `.btn.primary` visible;
- Export and Save PNG are one `.split` group;
- `#simBtn[aria-pressed=true]` shows the lit lamp;
- every button keeps its id, its shortcut and its menu keyboard behaviour (the existing export-menu tests pass);
- below 1280px the history buttons are icon-only with `aria-label`;
- at ≤800 they are in a "⋯" menu.

**Phase 3: The sheet is the hero.**
- Make `.paper` the sheet: shadow, full column height, grid pattern in the SVG (on screen only) and the `.titleblock` strip carrying `#title`/`#meta`.
- Add the new selection style, the paper-halo voltage tags with `--v-*-text`, and accent current dots.

*Done when:*
- at 1440×900 the sheet is ≥ 55% of the window area;
- the grid lines up with part pins: a pin at a multiple of 20 units lies on a grid line;
- `Save PNG`, SVG and PDF output contains no grid and no title strip unless asked (the existing export tests pass);
- a long title ends in an ellipsis inside the strip and never overlaps the drawing;
- the voltage tags are ≥4.5:1 on `--paper` in both themes.

**Phase 4: Columns, not cards.**
- Three-column layout (§3) with `.panel` borders and backgrounds removed.
- The camera becomes the rail thumbnail or the command-bar chip, and the no-camera state becomes one line.
- `#descBox` moves to the rail.

*Done when:*
- there is no element with both a border and a background inside `main` except the sheet, inputs and the ask bar;
- without a camera, the camera region is ≤ 48px tall;
- at 1024×700 the rail is gone and `#camChip` shows the frozen state and Back to live;
- at 800px everything stacks and the page scrolls;
- the scan phase (`main.phase-scan`) still fills the window.

**Phase 5: Instruments.**
- Inspector header, fields grid and readout.
- Sim table with split units, selected-row link, legend ramp, segmented switches, and hot rows in `--warn-text`.
- Chat as a transcript.

*Done when:*
- selecting a part highlights its sim row, and selecting a row selects the part;
- values are right-aligned mono with the unit in its own span, and the decimals of 9.00/7.16/1.84 line up (screenshot test);
- the readout shows Across, Through and Power when Simulate is on and hides when it is off;
- the 26-part table scrolls inside the column without growing the page;
- chat turns read "You"/"Claude" with no bubbles.

**Phase 6: Status line, dialogs, motion.**
- `#toast` becomes the footer status line, and `.editbar-hint` moves there.
- Restyle the settings, Recent and LaTeX dialogs.
- Reduce motion to the dots, the lamp and the caret.

*Done when:*
- no toast ever overlaps `main`: a headless test opens a drawing and asserts the status rect does not intersect `#paper`, `#askbar` or `#simTable`;
- the status line has `role="status"` and `aria-live="polite"`;
- every dialog has one primary button;
- with `prefers-reduced-motion: reduce`, `getAnimations()` on the page returns none while simulating.
