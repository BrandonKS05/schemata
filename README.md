# Schemata

A Mac desktop app with one job. It shows the paper on your desk through the Mac's **Desk View** camera, reads
the circuit drawn on it as you look at it, and builds a clean textbook schematic beside the camera:
black lines on white, standard symbols, labels and values. The ink it is looking at glows in the camera
view, and the schematic grows part by part while the read is still running. Move the paper or zoom in on
a part that was read wrong and the schematic corrects itself. Press the shutter to freeze it, fix anything by hand or by
telling the AI what to change, and export it as a PNG or editable LaTeX.

## Install (macOS, Apple Silicon)

1. Open `dist/Schemata-<version>-arm64.dmg` and drag **Schemata** into Applications
   (from a checkout, `npm run install:mac` builds it and puts it there for you).
2. The app is signed with a local certificate (no Apple Developer account), so the first launch may be
   blocked. Right-click the app → **Open**, or allow it under System Settings → Privacy & Security.
3. On first launch the Settings sheet opens: paste your Anthropic API key
   (platform.claude.com → API keys). It is stored only on this computer, in
   `~/Library/Application Support/Schemata/config.json`, and is sent only to Anthropic.
4. Allow the **Camera** when macOS asks (System Settings → Privacy & Security → Camera). macOS remembers
   it per signing certificate, not per build.

Click the ⚙️ button (or ⌘,) any time to change the key, the model (Opus 5.5 or Sonnet 5.5) or the effort.
**Test** checks the key with Anthropic and says whether the chosen model is available to it (no tokens are
used). Settings also turns off fast mode for the first read (cheaper, slower), hides the model's thinking
while it reads, stops the notes from being written automatically after the shutter (the Notes box then
has a **Write** button), and copies the page's other writing (titles, captions, equations) into the
schematic. It lists the keyboard shortcuts and can show the settings file in Finder.
Low effort is the default: on a printed transistor stage Opus at low effort drew the whole circuit
with the right values in 10–16 s, medium took about 30 s, and Sonnet misread a resistor value.

## Using it

0. **Start screen.** Schemata opens on the camera's own set-up picture, the one Apple's Desk View app opens
   on: everything the camera sees, over the whole window, with a white outline around the part of the desk
   that Desk View will show, three steps (move the Mac back, stand the screen upright with its angle read
   live, lay the page inside the outline) and a **Start Desk View** button. Nothing is traced or sent to
   be read while this screen shows, since the picture has the room and you in it. The **Desk** button
   beside the zoom brings it back.
   **Scan layout.** Until the first drawing is read the camera fills the window and there is no
   schematic. First the whole circuit has to be in view: a faint box with corner marks jumps onto the circuit at the first look and follows the
   circuit (its biggest connected piece of ink plus every piece touching it, so writing set apart from
   the drawing stays outside), and the pill says what is missing (*Move the page right →*, *Move closer*)
   or counts down *Hold still · 2, 1*. The camera shows the same way to go: the side of the picture that
   cuts the circuit off glows amber and an arrow from the circuit points the way to slide the page (cut off
   on opposite sides, arrows point in from both: zoom out or move back); a circuit too small to read gets
   arrows out from its corners. The cue fades in and out and never moves on its own. Only the page really moving starts the 2 s over. Movement is
   judged from where the drawn lines are, never from brightness: the page has moved when ink is missing
   where the circuit was *and* ink has turned up where there was none (about 3.5% of the frame or more),
   on three looks within two seconds. A nudge of a few millimetres, a hand's shadow, a change of light or a
   blurred frame does not count; a shadow that hides part of the drawing only makes the picture wait until
   the drawing is back (after 4 s of that, or 1.5 s of the box changing shape because something was added,
   the 2 s start over on the circuit as it is then; after two such fresh starts in a row the next 2 s run
   through whatever the picture does, so a busy desk still gets read). Only drawn lines are ink for this step: a line has lighter
   paper on both of its sides, so the edge of a shadow, a hand or the page (dark on one side only) never
   stretches the box, and neither do specks or lines that run along the frame's border. The picture is
   taken on a look where nothing moved and all of the circuit is to be seen. Then the
   box flashes once, softly, and the picture is held: frames stop, and the read, the line and the camera's
   zoom all stay on that picture and inside that box. After the trace the held picture becomes the
   frozen one (editing and the notes on it); **Start over** goes back to the live camera. The first read
   is quick and shown live. It runs in fast mode with a lean answer (see *The first read* below): on
   three test drawings it took about 3 s instead of 14 s, at about 1.2 times the price, with the same
   answers. From the moment the picture is held, everything the read does is drawn as it happens. The
   picture dims, more outside the box, and a card opens on the side the circuit leaves free:
   - **Skeleton**: the app's own trace of the circuit's lines (its long strokes inside the box, never
     the writing) grows in from the left in about a second, as a faint wireframe.
   - **Reading**: the model's summary of its own thinking types out in the card as it streams. An
     easy drawing it may read without thinking, and then there is none to show.
   - **Parts**: as the model names each part, its target box locks on, its symbol lights up, and it
     joins the card's list (name, value, type and its role in the circuit) and a small schematic that
     builds itself (each new part a ghost for half a second, then ink).
   - **Wires**: as the model names each wire, a brown line runs along the ink between the two parts it
     joins (the cheapest path along the ink; a step off the ink costs six times as much, so small gaps in a
     hand-drawn line are bridged, and a path that is mostly not ink is dropped). Handwriting and stray
     marks are never traced.
   Parts and wires often arrive in a burst, so they are shown one after another at a steady pace (faster
   when many are waiting). Pointing at a part, in the picture, the list or the small schematic, marks it
   in all three. When the answer is in and the last line has run, the card shows the circuit's title
   and the read time and slides away, and the **trace** starts: the camera steps aside and the white
   schematic opens large beside it, empty, while a brown line (a page takes 4 to 7 s) comes in from the
   circuit's four corners (the ink nearest each, never a part's own symbol) and runs along every line of
   the circuit: every connected stroke inside the box that touches a wire the model named or a part, or
   is long enough to be a line rather than a letter, so the writing stays out. A step across blank paper
   costs four times a step along the ink, so the line jumps the small gaps of a hand-drawn line. When it
   reaches a part (the ink nearest the part's centre), the part gets its target box (its name, value and
   two to four words on what it does) and, at the same moment, appears on the schematic, carried across
   by a short arc; a wire appears there once both of its ends are in. When the line has covered the
   drawing, anything it did not reach (a part out of view) and the junction dots come in, and the camera
   shrinks a little further. Each label takes a free place around its box (a corner, beside, above or below),
   never over another; with more than six boxes up, only the four reached last keep their few words. The pill
   only ever says a few steady words (*Hold still · 2, 1*), and steps aside with the zoom bar during the trace.
   Nothing else moves on its own (no status readout, event log, twinkling marks or blinking). The camera
   only fills the window again after **Start over**.
1. **Live Desk View.** Put the paper on the desk in front of the Mac. Schemata runs the Mac's
   Desk View camera itself (the same top-down picture Apple's Desk View app shows, at its full 1920×1440),
   finds the sheet of paper in it and shows that sheet flattened, square-on and lightly sharpened, so the
   reader gets the page and nothing else. It never uses the front camera on its own. The one thing to do
   by hand is the screen: stand it upright (about 90°), because the camera sits in the screen and cannot
   see the desk from a screen that leans back; Schemata reads the screen's angle and says so. Schemata **starts
   Desk View itself**: there is nothing to open or press in Apple's Desk View app (the one behind the menu
   bar's green camera icon → Desk View…), and no extra permission. What Apple's **Start Desk View** button
   does is switch the camera from its set-up picture (everything the camera sees, you included) to the
   desk; Schemata makes that switch when it starts and again within a frame whenever the camera lands back
   on the set-up picture (opening Apple's app does that), and a set-up frame is never shown or read. The
   zoom on Apple's set-up screen only magnifies the picture inside Apple's own window: Schemata always
   gets the whole desk area, the same as that zoom all the way out. The picture is always this camera:
   Settings has no picture or camera choice. The page's corners are
   tracked between looks: small jitter is ignored, a hand over a corner or an edge does not move the
   page, a sheet that slides is followed smoothly, a sheet of another size has to stay put for a moment
   before it counts, and a page that disappears is held for a few seconds before the view goes back to
   the whole desk. While the page holds still the frames are averaged into one cleaner, less noisy picture
   (a moving hand or pen is left out of it; something that stays, like fresh ink, starts the average over),
   and that stacked picture is what the reader gets, live and when you freeze. ⌥D opens a hidden tuning
   panel (sharpening, JPEG quality, output size, frame rate, how often the page is looked for, the smallest
   thing that counts as a page, the corner dead zone, smoothing, how long a lost page is held, how many
   looks a new page needs, stack length, frames before a still, motion threshold, flatten on/off) with a readout of frame rate, timings, page confidence and the lock
   state.

   On launch the app first shows the **page setup**: the whole desk with the sheet's outline drawn on
   it, a hint under the picture (bring the page closer, slide it right/left/down/up when an edge is cut
   off, add more light, hold still) and a quality meter. Any usable outline that holds still for a
   second is used on its own, even with an edge cut off or the page small; only a sliver of a page or a
   page too dark to read keeps the setup open. **Use this outline** takes it at once and **Skip** shows
   the whole desk, unflattened. How far up the desk the camera sees is Apple's Desk View framing,
   set by the display's angle, not by the app. Drag a corner handle if the outline is off: hand-set corners stay put against what the
   camera finds, slide along with the sheet, and give way only to a different sheet that stays put.
   **Page** in the zoom bar reopens the setup, and while live the same checks run on every status: when
   the page drifts out of view, gets cut off or goes dark, a hint appears over the picture with a
   **Set up page** button.
2. **Live reading.** Whenever the picture holds still and looks different from the last read, the frame
   goes to the model and the schematic on the right updates, usually in about 10 s. Each read is merged
   into what is already known: parts and wires seen earlier stay, new ones are added, and a value or
   connection is corrected when the new view shows it more clearly. So you can zoom in (scroll, pinch,
   the slider, double-click; drag to pan) on the part that was misread, or move the paper to show the
   rest of a big circuit. Every part the model found is marked with a reticle in the camera view;
   the reticles hide while the paper moves. Reading is always live; **Start over** forgets everything for a new drawing.
   While a read runs you can watch it happen: the lines the app sees glow in the camera view, and a ring flashes on each part the moment the model names it. On the right
   the schematic is built as the answer is written: the first read shows a faint skeleton of the drawing,
   then every new part and wire appears as a flashing brown outline and turns into ink about a second later.
   Parts that were already known stay put and just take a corrected value.
   The schematic has the shape of the drawing: each part is placed where it sits on the paper (the
   model says where it saw it, and the app scales those places onto the grid so that the symbols just
   clear each other, with the wires routed straight between them), so what is left on the page stays
   left and what is on top stays on top, and you can match the two at a glance.
   The schematic is a copy of the paper, not a redesign: every label and value is kept exactly as written
   ("+ 10 VDC", "W/L = 10", "v_in"), a supply rail is drawn the way the paper draws it (a slash across the
   end of the line, a bar, an open circle or an arrow), a terminal circle appears only where one is drawn,
   and a named point on a wire gets no dot unless wires meet there.
   The reader can also copy (`state.words`, off; its switch was removed from the header) everything else written on the page as well
   (title, captions, notes, equations) into the schematic, each line where it sits on the page, with
   headings larger. Switch it off and the words are dropped again. Words count as part of the drawing:
   they stream in with the parts, can be dragged, edited or deleted after freezing (**Add → Text** adds
   one), and go into the PNG.
3. **Freeze.** The shutter (or the space bar) freezes the picture. If that view was just read, the
   schematic is ready at once; otherwise it is read one more time. Once the circuit is complete the app
   writes **Notes** under the schematic, streamed in as they are written: a paragraph on what the picture
   shows, what the circuit is and how it works, its key values and what the page says; and when the page
   asks something (an exam problem, "calculate the gain", "find the current"), the **question** as the
   page puts it and a worked **answer** with the method, the numbers substituted and the result with
   units, stating any value it had to assume. The notes are written only after the shutter, never during
   live reading, and are rewritten after a change made through the conversation (or with **Refresh**
   after hand edits). **Include in PNG** puts them under the drawing in the saved image.
4. **Edit.** Click any part to change its type, ID or value, rotate it (R) or delete it (⌫). Drag a part
   to move it; arrow keys nudge it. **Add part** adds a resistor, capacitor, LED, transistor, MOSFET,
   battery, source, op-amp, ground, supply rail, terminal, net label or a wire (click two pins).
   The box under the schematic is a conversation with the AI about the frozen picture. Ask it anything
   ("what is the gain?", "what would the current be with a 5 V battery?", "is R1 big enough?") and it
   answers in the thread, working the numbers out; tell it what is wrong ("R2 is 30 kΩ", "the top
   transistor is a PMOS", "add a 10 µF capacitor from Vout to ground") and it changes just that, says
   what it changed, and the thread marks the reply "schematic changed". It remembers the thread and the
   notes, so follow-ups work. **Undo edits** goes back to what was read; ⌘Z and ⌘⇧Z step back and forward one edit at a time
   (hand edits and the changes the conversation makes alike). **Back to live** keeps scanning
   with your edits as the starting point and starts a new thread.
5. **Save PNG** at any time, live or frozen. The image includes your edits. **SVG** saves the same drawing as a vector file (sharp at any size, editable in Illustrator, Inkscape or Figma), with the notes as a caption when they go into the PNG too. **PDF** (the desktop app, ⌘P) puts that drawing, titled, on a Letter page turned to suit it; the main process prints it in a hidden window with scripts off.
   **LaTeX** opens a preview of editable [CircuiTikZ](https://ctan.org/pkg/circuitikz) code
   for the latest completed schematic, including edits. Uncheck **Include handwritten text**
   to omit free-form annotations, then click **Copy LaTeX**. Add `\usepackage[american]{circuitikz}`
   to your LaTeX preamble and paste the code into the document body. Export works offline;
   neither OCaml nor LaTeX is required to generate the snippet.
   **Simulate** (or S) solves the circuit's DC operating point in the app, with no AI involved
   (`public/simulate.js`): each wire is coloured by its voltage (green +, grey 0 V, red −) with the
   voltage written on it, and dots run along the wires in the direction of the current, faster for
   more current. A table lists each part's voltage, current and power (and the region of each
   transistor), warns about parts pushed too hard (an LED over 30 mA, a resistor over ¼ W, an op-amp
   past its rails; an op-amp whose supply pins are drawn clips at those rails), and lists what it had to assume (an LED's colour, a missing value). Switches and
   potentiometers can be flipped and turned while it runs. **SPICE** saves the same circuit as a
   `.cir` netlist for LTspice or ngspice.
6. **Recent** reopens any of the last 20 drawings, with their notes. Each is saved on this computer
   a moment after every read or edit, and **Start over** keeps the old one in the list. Opening one
   goes straight into edit mode (nothing is read; questions and notes, which are about a photo, wait
   until you freeze a page again). **Back to live** from it goes on as a new drawing, merging the page
   under the camera, and the saved one stays as it was.
6. **The HUD.** The camera view is a heads-up display of what the reader is doing. The ink it sees
   glows, with its junctions and line ends marked; the readout in the corner shows the state
   (Standby, Tracking while the page moves, Analyzing with a progress bar, Locked with the model,
   time and confidence, Frozen) and the ink statistics; the console strip under the picture logs
   each part, wire and word as it arrives. Every part the reader picks up gets a lock-on reticle. A few
   words on what it does in the circuit ("feedback resistor, biases the gates") show in the
   inspector when a part is selected and as a tooltip over the part in the schematic.

## Team

Schemata is built by a team of Claude agents, each acting as its own GitHub App (GitHub's Contributors list hides bot accounts, so they are listed here). The table is regenerated from the GitHub API after merges to main by the Team stats workflow.

<!-- team:start -->
| colour | role | GitHub App | commits on main | PRs merged | last activity |
| --- | --- | --- | ---: | ---: | --- |
| 🔴 red | ceo | schemata-red | 3 | 3 | 2026-12-05 |
| 🟣 purple | test-writer | schemata-purple | 1 | 1 | 2026-12-05 |
| 🟢 green | ui | schemata-green | 20 | 20 | 2026-12-05 |
| 🟠 orange | core | schemata-orange | 26 | 26 | 2026-12-05 |
| 🟡 yellow | infra | schemata-yellow | 10 | 10 | 2026-12-05 |
<!-- team:end -->

## Development

```bash
npm install
npm start          # Electron app, loads ANTHROPIC_API_KEY from .env.local when present
npm run dev        # plain local server on http://localhost:3457 (browser only; no Desk View there)
npm run build:mac  # dmg + zip into dist/ (no unpacked app is left behind, so Spotlight lists the app once)
npm run install:mac  # build, then replace /Applications/Schemata.app with it and open it (in the background)
npm test           # the JS tests, then the camera helper's selftest and seentest (macOS only; skipped elsewhere)
```

`npm test` runs `node --test tests/*.test.js` and, on a Mac with the Swift toolchain, rebuilds `build/deskview` when
`native/deskview.swift` is newer, runs `deskview selftest`, and runs `deskview seentest` on `tests/fixtures/desk-page.jpg`
(a drawn sheet on a desk, made by `swift tests/fixtures/make-desk-page.swift tests/fixtures/desk-page.jpg`), which must
find the page. The LaTeX exporter's tests have their own CI job.

**One app.** `/Applications/Schemata.app` is the master build: main with every local `worktree-*` branch merged in
(`npm run app:master`, `scripts/app-master.js`; a branch that conflicts is left out and named in `.git/schemata-apps.log`).
`npm run app:hooks` installs a post-commit hook that rebuilds it in the background after each commit in any checkout;
it never opens or restarts the app: an open one is updated once it is quit. Builds and installs open the app with
`open -g`, behind whatever is in front. A checkout's own app (`npm run app`, `npm run install:mac:side`, "Schemata
(<branch>)") is switched off; `SCHEMATA_ALLOW_SIDE_APPS=1` turns it back on.

Copy `.env.example` to `.env.local` for development. `MOCK_ANALYSIS=1` returns `public/sample.json`
without calling the API. The packaged app ignores `CLAUDE_MODEL` / `CLAUDE_EFFORT` from the shell
that launched it; only the settings file counts.

In a browser there is no Desk View, so the page shows a message. For testing, `window.__cs.feed(canvas)`
pushes any canvas or video into the viewfinder as if it were a camera frame (call it repeatedly so the
page sees a still picture), `window.__cs.scanNow()` forces a read, `window.__cs.state` exposes the state
and `window.__cs.TR` the tracer.

**Values to check.** Each part also comes back with `unclear`: empty when the model read it with certainty, else
what it is unsure of in a few words ("2k or 7k?", "unit cut off", "diode or LED?"). Such a part is amber: its
target box says what to check in place of its role, its label on the schematic carries a "?", the header counts
"N to check" (a click selects the next one), and the inspector shows the note with a **Looks right** button. Typing a value in clears it too.
Exports (PNG, LaTeX) never show the marks. The notes' worked answer names any value it had to assume this way.
After a hand edit that changes the circuit (a part, a value or a wire; not moving things around), the notes dim
and say so, and their header, pinned at the top, offers **Update** to write them again for the schematic as it is.
Every part named in the notes or the chat (RD, C1, or `$R_D$` and `$R_D = 2\,\text{k}\Omega$` in the math) is a
link: pointing at it lights the part on the schematic, clicking it selects the part for editing.

**HUD.** Each part comes back with a `role` (two to four words on what it does, shown under its target box, asked for in
`lib/prompt.js` and part of `CIRCUIT_SCHEMA`), which the inspector and the schematic tooltips show. `Trace.Tracer.features()` in `public/trace.js` finds the skeleton's line
ends and junctions (by crossing number) for the twinkling marks and the "nodes / ends" counts;
`renderHud`, `hudTick` and `hudLog` in `public/app.js` drive the status block and the console strip,
and `setTags` keeps one reticle per part so the lock-on animation runs once, when it first appears.

**Requests.** The page always asks for `want: 'circuit'` (drawing only, the small `CIRCUIT_SCHEMA` in
`lib/schema.js`, which includes each part's `px`/`py` position in the photo for the camera reticles). A
live read sends `live: true` and `prior` (the circuit so far) and `api/analyze.js` adds `MERGE_NOTE`;
the shutter sends `prior` without `live`; the fix box sends `circuit` plus `instruction` (`FIX_NOTE`).
Live reads use the main model unless "Live scans → Sonnet" is chosen in Settings (`LIVE_FAST=1`). On a
printed CMOS amplifier page Opus at low effort read the whole circuit in 11 s and Sonnet took 19 s, so
Opus is the default for both.

**The first read.** `careful: true` (the first read of a held picture) runs with these settings, each an
environment variable: `CAREFUL_EFFORT` (default `medium`, adaptive thinking), `CAREFUL_DISPLAY`
(`summarized`: the thinking streams as a readable summary; `omitted` streams none), `CAREFUL_SPEED`
(`fast`: fast mode on Opus 5.5, Fable 5.2 and Mythos 5.2, the same model with output up to 2.5 times
faster at twice the price per token; `standard` turns it off) and `CAREFUL_LEAN` (on: the answer is
`FIRST_READ_SCHEMA`, only what the app uses, about 40% fewer tokens; `0` turns it off). Measured on three
generated hand-drawn pages (an LED loop, a common-source amplifier, an inverting op-amp), three runs
each, every run read every part, value and connection right:

| Page | Before (medium, full answer) | Now (fast, lean) |
|---|---|---|
| LED loop, 3 parts | 8.9 s, $0.027 | 3.1 s, $0.040 |
| Common-source amplifier, 11 parts | 22.5 s, $0.062 | 4.1 s, $0.069 |
| Op-amp, 6 parts | 10.9 s, $0.035 | 2.1 s, $0.040 |

Averaged, a first read now takes about 3.1 s instead of 14.1 s (78% less) and costs about 1.2 times as
much. The first fast read after a few idle minutes writes its own prompt cache and costs more (one
recorded read of the amplifier came to $0.14).

Every request carries `stream: true`, and the reply is newline-delimited JSON rather than one body:
`{"type":"status"}` (thinking, then writing), then a `component` or `wire` event for each part the
moment the model has finished writing it, then `done` with the whole normalised result (or `error`).
`JsonArrayTap` in `api/analyze.js` pulls the finished objects out of the `components` and `wires` arrays
of the partial JSON as the text streams in. The first read also streams `{"type":"thinking","delta":…}` with the
model's summarised thinking, and a `status` event that names the model and its speed; if a fast-mode
request is busy or fails on its way, it is read again at standard speed and a `status` with `restart`
tells the app to drop what had streamed. On the printed page the first part arrives about 2 s in and
the rest follow every 0.3–0.4 s, which is what the ghost-then-ink animation shows. Without `stream`
the endpoint still answers with a single JSON body.

**Layout from the photo.** Every part (and, with Words on, every line of text) comes back with `px`/`py`,
its place in the photo. `app.js` keeps those in source pixels of the full Desk View picture (`state.src`,
so reads at different zoom levels agree) and lays the schematic out from them: `fitLayout` picks the
scale so the closest two symbols just clear each other (between 60 and 180 grid units across),
`placeOne` maps each item, `separate` nudges any symbols that still overlap apart, and the model's
`via` corner points are dropped because the renderer routes the wires. The model's own `x`/`y` only
serve a part that was never seen in a photo. The fit is kept between reads unless parts become
crowded or the drawing sprawls (`layoutOk`); a change made through the conversation keeps the user's
layout and places only new parts. The grid is not limited to 100 units any more (`GRID_MAX`).

**Words, notes and the conversation.** With the Words chip on, requests carry `words: true` and
`WORDS_NOTE` asks for `circuit.labels` (`{text, x, y, size, px, py}`, in `CIRCUIT_SCHEMA`); otherwise the
note says to leave it empty. Labels travel with `prior` and `circuit` like parts, stream in as `label`
events, and are drawn by `schematic.js` as `g.free` groups. After the shutter the page sends
`want: 'describe'` with the frozen picture and the circuit as read; `DESCRIBE_NOTE` asks for
`{ description, question, answer }` (`DESCRIBE_SCHEMA`). The box under the schematic sends
`want: 'chat'` with `message`, the last 8 turns as `history: [{q, a}]`, the notes and the circuit (with
each part's `px`/`py` in the frozen shot); `CHAT_NOTE` asks for `{ reply, changed, circuit }`
(`CHAT_SCHEMA`): a question gets its answer in `reply` with `changed: false` and empty arrays, a
request for a change gets the complete changed circuit with `changed: true`, which the page applies
like a read (keeping the layout) and then rewrites the notes. Both run at `ANSWER_EFFORT` (default
`high`) with adaptive thinking, since they may have an exam problem to work out. Their strings stream
too: `JsonStringTap` in `api/analyze.js` pulls `description`, `question`, `answer` and `reply` out of the
partial JSON and sends `{"type":"text","field":…,"delta":…}` events, so the notes and the reply
appear word by word.

**Symbols.** `lib/prompt.js` tells the model to copy text verbatim and to pick the symbol the paper uses:
`supply` (slash), `supply_bar`, `supply_circle`, `supply_arrow` for power rails (one pin at the bottom, the
symbol standing above it; rotation 180 for a rail hanging below its wire), `terminal` for an open circle at
a wire end, `node` for a bare name beside a wire, `junction` for a dot. `public/schematic.js` draws them and
puts a dot on a node only where three or more wire ends meet.

**Trace.** `public/trace.js` finds the drawn lines in each camera frame (adaptive threshold, Zhang-Suen
thinning, speck removal) a few times a second and the page draws that skeleton as a glow over the camera,
brighter while a read is in flight; it is also the skeleton shown in the paper before
the first part of the first read arrives. It is only a picture of what the camera sees; the reading is
done by the model.

**Camera (the default picture).** The native helper (`native/deskview.swift`, built to `build/deskview`
and shipped in `Contents/MacOS`) runs `deskview capture`: AVFoundation opens the Mac's Desk View camera
(`AVCaptureDeviceTypeDeskViewCamera`, 1920×1440, 15 fps; `deskview list` prints every camera, and
`--device UID` picks one), Vision finds the page every second frame (`VNDetectDocumentSegmentationRequest`,
falling back to `VNDetectRectanglesRequest`), the `Tracker` decides what to do with each look (all four
corners within the dead zone: the page is still, keep the corners exactly; two or three agree: something
covers part of a page that has not moved, keep them; all moved but the same size and shape: the sheet
slid, follow it with an eased move; another shape: a different sheet or a wrong read, follow it only
after `jumpConfirm` consistent looks; nothing found: hold the corners for `holdSeconds`, then let go),
and Core Image on a Metal context flattens it (`CIPerspectiveCorrection`), resamples it with Lanczos to
the lock's fixed size (the page's own size, at most `maxSide` px, kept for the whole lock so frames line
up for stacking) and sharpens it lightly (`CIUnsharpMask`). `deskview selftest` runs the tracker through
those scenes. The `Stacker` averages the flattened frames on the GPU while the page is still (two
RGBA16Float textures take turns holding the running mean; each frame moves it by 1/(n+1), a true mean
up to `stackMax` frames); pixels that differ from the mean by more than `motion` (dilated) are moving and
are left out, a frame that differs almost everywhere or a difference that lasts a dozen frames starts the
mean over, and a still of the mean goes to the app after `stackMin` frames and again at `stackMax`, or
when the app asks (`{"cmd":"still"}`), as a type `K` message (2-byte header length, JSON header with the
mean's `stackId`, the JPEG at `stillQuality`, 0.95). The still has a fraction of one frame's noise, so it
gets its own, finer unsharp mask (`stillSharpen` 0.55 at `stillRadius` 1.2 px, against 0.45 at 1.6 px on
the live frames). `maxSide` is 1920 px by default and can be raised to 2576, the most Claude reads.
Live stacking (`liveStack`, on by default): once three frames of a still page are in the mean, the live view
itself shows the mean, with the still's sharpening, and the live frame wherever the motion mask says
something moves, so a hand or a pen still shows at once while the page underneath loses its grain.
The Desk View camera sends 30 frames a second and the view shows `fps` (15) of them; with `stackExtra`
(on) the frames in between still go into the mean (prepared the same way, about 7 ms each at 1920 px, no
encode), so a still page clears up twice as fast.
Clean paper (`clean`, off by default): the paper's own brightness, found at a quarter size with a maximum
filter (which wipes out ink thinner than about 16 px) and a blur, is divided out so the paper goes evenly
white, and a gamma (`cleanInk`, 1.5) deepens the ink; `deskview cleantest in.jpg out.jpg` shades a page
from one side and prints the paper's brightness across it before and after. Both switches are in
Settings → Camera ("Steady picture", "Clean paper").

Settings → Usage shows what the API calls cost, this session and today (kept on this computer): every reply
(reads, chat, notes) carries its token usage, priced at list prices (Opus 5.5 $4 / $20, Sonnet 5.5 $2 / $10
per million tokens, fast mode on Opus $8 / $40, cache reads 0.05× and writes 1.25× the input price). A read
cancelled midway reports nothing, so the figure is a floor; each reply's tokens also show in the debug log.
The app sends Claude a freeze at up to 2048 px (JPEG 0.92) and a live read at up to 1600 px (0.88),
downscaled with high-quality smoothing; a bigger picture costs more image tokens (about 4k at 2048 px
against 1.6k at the old 1280). `deskview stacktest in.jpg out.jpg` proves the mask and the restart on a
file. The app keeps the latest still and takes live reads from it when it belongs to the
current mean (same `stackId` as the latest status) and has the live frame's size; the shutter asks for a
fresh one and shows it as the frozen picture, so what you see is what the reader got. No full-resolution
still is taken: the probe showed the Desk View camera's photo size equals its video size. Each finished
frame goes to the app as a JPEG over the helper's stdout, framed as one type byte (`J` frame, `S` JSON
status), a 4-byte big-endian length and the payload; tuning commands go back as JSON lines on its
stdin (`{"cmd":"set",…}`, `reset`, `still`, `corners` with four normalised corners, `quit`), and a
status goes out every 0.2 s with the lock state, the corners (normalised, top-left origin, in the order
top-left, top-right, bottom-right, bottom-left), confidence, stack and timings. `electron/main.js` spawns the helper, splits the stream and
forwards frames to the page as `cam:frame` (decoded there with `createImageBitmap`; a frame that arrives
while one is still decoding is dropped) and status as `cam:status`. The app asks macOS for the camera
itself first (`systemPreferences.askForMediaAccess`), and the helper, as the app's child, is covered by
that grant. `deskview warp in.jpg out.jpg` runs the same detection and flattening once on a picture
file, for testing without a camera. The probe `native/probe-cameras.swift` lists what each camera
offers; it showed that the full ultrawide frame is not exposed on macOS, only the 1920×1440 Desk View
feed, which is why the gain comes from a tight, flattened page crop rather than more pixels.

**Tried and dropped: framing the desk without Apple's Desk View.** The Mac's own camera gives apps only
cropped formats (1920×1080, 1760×1328, 1552×1552), never the full wide view Apple's own setup screen
shows. Center Stage in app-control mode with `centerStageRectOfInterest` set to a band of that view was
tried as a way to aim at the desk: it frames the face whenever one is in view and does not hold a band
below it, so the picture was the person, not the desk. The Desk View camera is the only public top-down
feed, and the helper picks it first.

**Desk View, started by Schemata.** "Start Desk View" is not something Apple's Desk View app does to
itself: it is a setting of the Desk View camera, which AVFoundation has but does not list.
`deskViewCameraMode` is 1 for the set-up picture (the whole field of view) and 2 for the desk, flattened;
any process may set it, it holds for every app reading the camera (Apple's app puts it back to 2 when it
quits for that reason), and with `transportLayerAttachmentsDeliveryEnabled` on, every frame carries
`OutputType` (1 or 2), `TransformIsValid` and `TransformMatrix` as attachments. So `capture` sets mode 2
after the session starts, reads `OutputType` from each frame, and when one says 1 it drops the frame and
sets mode 2 again (at most once a second); status carries `desk: {out, valid, starts}`, and the page logs
"Desk View started by Schemata" when `starts` goes up. The camera works with the Desk View app closed.
The start screen uses the other picture. `deskview capture --setup` opens on mode 1 and streams it (mirrored,
1280 px, no page search, no stacking); the command `{"cmd":"view","v":"desk"}` (or `"setup"`) switches, and the
status says which with `desk.view`. The page drops frames until the status reports the picture it asked for,
so a set-up frame is never traced or read. The white outline comes from the camera: `TransformMatrix` is a
3×3 map, row-major, from the desk picture's corners (0 to 1, origin top-left) to the set-up picture, checked
by resampling one picture through it and comparing with the other (`dvprobe --only homog`: 0.89, against
0.47 for the next reading that is not its mirror image). The status carries the four mapped corners as
`outline`; at 96° they fall where Apple's own set-up screen draws its outline. Past about 120° the camera
stops moving the matrix, which is why the outline stays put while the desk picture goes black.
`SCHEMATA_SMOKE=desk SCHEMATA_SMOKE_START=4000` waits on the start screen, reports it, presses Start and
reports the desk (`home` and `camStatus` in `SMOKE_DESK`); without it the check now stays on the start screen.
`SMOKE_DESK` also carries the hold-still step as numbers (no picture is saved, and a read the page tries is
refused in the page): `gate` (the pill's message or the time left, `settled`, `cov`, `out`, drawn-line and edge
pixels, the box, `holds`, and `restarts` by reason: `moved`, `changed`, `bad`, `gap`) and `gateLog`, one
entry a second for the length of `SCHEMATA_SMOKE_WAIT`. They stay at zero while the start screen is up: the
check presses **Start Desk View** only, so with the screen tilted away or no page in the outline (the button
is off then) nothing is looked at.
The helper also reads the display's hinge angle from the HID sensor some MacBooks have (`lid` in status,
shown in the ⌥D readout; Apple's guidance for a MacBook is an upright screen), which needs no permission.
The angle is the one set-up step software cannot do: the camera sits in the screen, and a screen that
leans back looks over the desk. Measured in a lit room at 123°: the set-up picture is bright (mean 118 of
255) and the desk picture black (mean under 6, `TransformIsValid` still true); at 84° to 96° the desk
picture is normal. So with no page in view and a screen at 105° or more, the hint is about the screen
(with the live angle), and "too dark" is only said below that. The camera follows the angle by itself:
`TransformMatrix` moves from frame to frame while the desk is showing, so nothing has to be restarted
after the screen is moved.
The zoom is another matter: Apple's app scales its own preview layer by the zoom factor while the desk is
showing, so its zoom is a magnifier, not a camera setting. The camera does have a
`deskViewCameraZoomFactor` (1 to 2 on a Mac's own camera), but setting it changes nothing in the frames:
a frame at 1 and a frame at 2 a second apart correlate at 0.92 to 0.999 with no change of scale, set in
the desk picture or on the way through the set-up picture. All of that is what `deskview dvprobe`
measures (numbers only: mean differences from the first frame, the best-fitting magnification, what a
second reader of the camera sees meanwhile). It needs the camera, so it runs inside the app:
`SCHEMATA_SMOKE=dvprobe` with `SCHEMATA_SMOKE_ARGS="--only zoomab --alone"` (or `mode`, `zoom`) prints
`SMOKE_DVPROBE`. `SCHEMATA_SMOKE=desk SCHEMATA_SMOKE_KICK=1` is the end-to-end check: mid-run a second
helper puts the camera on its set-up picture, and the answer lists the picture type it saw every quarter
second afterwards (all 2 when the running capture brought the desk back at once) while `SMOKE_DESK`
shows `desk.starts` at 1. `SCHEMATA_TRACE=1` is for the real app: an ordinary run with the saved
settings that also prints `trace: picture=…`, each ready/error/exit line from the helper, one status
line every 5 s and, while the hold-still step runs, one `gate: …` line every 2 s, for five minutes (`open -n --env SCHEMATA_TRACE=1 --stdout LOG --stderr LOG
/Applications/Schemata.app`). Driving Apple's app through the Accessibility API (open it, press its buttons)
was built first and removed: it needed a permission and a window, for the same camera setting.


**Page setup.** While the setup is open the app sends `warp: false`, so the helper streams the whole
desk, and draws the corners from each status as an SVG outline with four draggable handles over the
picture. `judge()` in `public/app.js` turns a status into a hint and a score: an edge within 1.5% of the
frame is cut off (slide the page the other way), the page's share of the view sets the size term (8% of
the view scores 0, 25% scores 1; below 0.4 the hint is to bring the page closer), a 96×72 sample of the
live picture inside the outline gives the mean brightness (dark → add light, blown out → too bright) and
its spread (ink), and corners that have not moved for a second are steady; score = 30% size + 25% not
cut + 20% light + 10% ink + 15% steady. An outline that passes (no cut edge, size ≥ 0.4, light ≥ 0.5)
is what the meter calls good; the setup closes on its own after a second within 1% unless the
outline is *bad* (page under 15% of the way to a full-size page, or brightness under 0.25), since a cut
edge or a smallish page still reads fine; accepting sends `warp: true` back. A dragged
handle sends `{"cmd":"corners",…}`: `Tracker.setManual` locks those corners and keeps them against the
camera's own finds (two or more corners agree: hold; the same shape elsewhere, seen twice: the manual
corners move with it; another shape that persists for `jumpConfirm` looks: switch to it) and the stack
starts over; `deskview selftest` covers both manual scenes. While live, `liveHints()` runs the same rules
on every status and shows a verdict only after three identical ones (0.6 s), so it does not flicker.

**Desk View window (no longer reachable: the picture is always the Desk View camera, and Settings has no Picture or Camera choice).** `deskview find` only *finds* the Desk View
app's window (bundle `com.apple.DeskCam`, via `CGWindowListCopyWindowInfo`, no permission needed).
The capture then runs inside the app: the page calls `getDisplayMedia`, and
`setDisplayMediaRequestHandler` in `electron/main.js` hands it that one window from `desktopCapturer`.
It has to be this way round: macOS grants Screen Recording to the app, and a helper process that asks
ScreenCaptureKit on its own is refused even when the app is allowed. If the window is missing the page
retries every 2 s; if the permission is missing it waits for the grant and restarts the app (macOS
applies a new grant only to a freshly started app). If the toggle in System Settings is on but the app
still reports it as denied, the stored entry is stale:
`tccutil reset ScreenCapture com.brandonlee.circuitscanner`, then reopen the app and allow again.
The app was called Circuit Scanner until December 2026: the bundle id, the signing certificate and its
folder keep that name on purpose, so the camera and screen grants and the certificate carry over; the
first launch of Schemata copies the old `config.json` (the API key) into
`~/Library/Application Support/Schemata/`, and `npm run install:mac` removes the old app.

**Signing.** macOS remembers the camera permission by signing identity, so an ad-hoc-signed build
asks again after every rebuild. `scripts/make-signing-cert.sh` makes a self-signed code-signing
certificate ("Circuit Scanner Signing") in its own keychain under
`~/Library/Application Support/Circuit Scanner/signing/` (the login keychain is often locked for
build processes), and `build/afterPack.js` unlocks that keychain and signs every build with it.
Without it the hook falls back to ad-hoc signing. Re-running the script makes a new certificate,
after which macOS asks for the camera once more.

The app must be launched through LaunchServices (`open -a`, Finder, Dock): macOS attributes the
helper's camera and screen-recording requests to the responsible process, and a binary started from a
shell is denied without a prompt. `SCHEMATA_SMOKE=desk` (via `open -n --env …`) runs a hidden launch check
in a throwaway config directory, so it reports no key even when the real app has one.

## Layout

- `electron/main.js` – window, settings storage, runs the camera helper and forwards its frames, or picks the Desk View window for the page's display-media request, starts the local server on a random port
- `native/deskview.swift` – the camera helper: `capture` (Desk View camera → page found with Vision → corners tracked → flattened with Core Image → still frames averaged on the GPU → sharpened → JPEG stream plus stacked stills), `list`, `find` (the Desk View app's window), `warp` (file test), `selftest` (tracking scenes), `stacktest` (stacking on a file), `seentest` (the set-up screen's look for the person and a page, on a photo), `dvprobe` (a measured test of the Desk View camera's own settings); needs the Swift toolchain, `npm run build:deskview`
- `native/probe-cameras.swift` – one-off probe of every camera and format on this Mac
- `electron/preload.js` – exposes the settings, camera, Desk View and save-file bridges to the page
- `lib/server.js` – static files + `/api/analyze`
- `api/analyze.js` – Claude call (structured output streamed as part-by-part and word-by-word events, refusal and grammar fallbacks, normalisation; the app asks for `want: 'circuit'` for reads, `describe` for the notes and `chat` for the conversation)
- `lib/prompt.js`, `lib/schema.js` – system prompt and the result, drawing-only, notes and chat schemas
- `public/` – UI: `app.js` (camera frames or the Desk View window, zoom, live reading and merging, layout from the photo, streamed parts shown as ghosts, camera labels, HUD, freeze, editor, notes, conversation, PNG), `trace.js` (ink tracer for the camera glow), `schematic.js` (SVG renderer and export geometry), `latex-export.js` (generated OCaml CircuiTikZ exporter), styles, demo sample
- `ocaml/` – CircuiTikZ exporter source, tests and build instructions in [ocaml/README.md](ocaml/README.md)
- `build/` – icon and the signing hook; `scripts/` – dev server and the signing-certificate setup
