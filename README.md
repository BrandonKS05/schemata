# Schemata

A Mac desktop app with one job. It shows the paper on your desk through the Mac's **Desk View** camera, reads
the circuit drawn on it as you look at it, and builds a clean textbook schematic beside the camera:
black lines on white, standard symbols, labels and values. The ink it is looking at glows in the camera
view, and the schematic grows part by part while the read is still running. Move the paper or zoom in on
a part that was read wrong and the schematic corrects itself. Press the shutter to freeze it, fix anything by hand or by
telling the AI what to change, and save it as a PNG.

## Install (macOS, Apple Silicon)

1. Open `dist/Schemata-<version>-arm64.dmg` and drag **Schemata** into Applications
   (from a checkout, `npm run install:mac` builds it and puts it there for you).
2. The app is signed with a local certificate (no Apple Developer account), so the first launch may be
   blocked. Right-click the app → **Open**, or allow it under System Settings → Privacy & Security.
3. On first launch the Settings sheet opens: paste your Anthropic API key
   (platform.claude.com → API keys). It is stored only on this computer, in
   `~/Library/Application Support/Schemata/config.json`, and is sent only to Anthropic.
4. Allow the **Camera** when macOS asks (System Settings → Privacy & Security → Camera). macOS remembers
   it per signing certificate, not per build. The old way of getting the picture, capturing the Desk View
   app's window, is still there under Settings → Picture and needs **Screen Recording** instead.
5. Optional: allow **Accessibility** when the note under the picture asks. It lets Schemata open Apple's
   Desk View app, zoom it out and press Start Desk View for you. The code that uses it only ever talks
   to the Desk View app.

Click the ⚙️ button any time to change the key, the model (Opus 5.5 or Sonnet 5.5) or the effort.
Low effort is the default: on a printed transistor stage Opus at low effort drew the whole circuit
with the right values in 10–16 s, medium took about 30 s, and Sonnet misread a resistor value.

## Using it

1. **Live Desk View.** Put the paper on the desk in front of the Mac. Schemata runs the Mac's
   Desk View camera itself (the same top-down picture Apple's Desk View app shows, at its full 1920×1440),
   finds the sheet of paper in it and shows that sheet flattened, square-on and lightly sharpened, so the
   reader gets the page and nothing else. It never uses the front camera on its own. Schemata also sets
   up **Apple's Desk View app** for you (the one behind the menu bar's green camera icon → Desk View…):
   it opens it in the background, zooms its viewing area all the way out and presses **Start Desk
   View**, so there is nothing to click there. macOS allows that only after you switch Schemata on under
   Privacy & Security → Accessibility; a note under the picture asks once, and Settings → Apple's Desk
   View turns it off. Settings → Picture switches to the old way, capturing the **Desk View app's**
   window, and Settings → Camera picks another Desk View camera (an iPhone's) if there is one. The page's corners are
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
   rest of a big circuit. Every part the model found is labelled in the camera view with its name and
   value; the labels hide while the paper moves. The **Live** chip at the top pauses and resumes
   reading; **Start over** forgets everything for a new drawing.
   While a read runs you can watch it happen: the lines the app sees glow in the camera view, a light
   sweeps across the picture, and a ring flashes on each part the moment the model names it. On the right
   the schematic is built as the answer is written: the first read shows a faint skeleton of the drawing,
   then every new part and wire appears as a flashing blue outline and turns into ink about a second later.
   Parts that were already known stay put and just take a corrected value.
   The schematic has the shape of the drawing: each part is placed where it sits on the paper (the
   model says where it saw it, and the app scales those places onto the grid so that the symbols just
   clear each other, with the wires routed straight between them), so what is left on the page stays
   left and what is on top stays on top, and you can match the two at a glance.
   The schematic is a copy of the paper, not a redesign: every label and value is kept exactly as written
   ("+ 10 VDC", "W/L = 10", "v_in"), a supply rail is drawn the way the paper draws it (a slash across the
   end of the line, a bar, an open circle or an arrow), a terminal circle appears only where one is drawn,
   and a named point on a wire gets no dot unless wires meet there.
   The **Words** chip at the top makes the reader copy everything else written on the page as well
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
   notes, so follow-ups work. **Undo edits** goes back to what was read. **Back to live** keeps scanning
   with your edits as the starting point and starts a new thread.
5. **Save PNG** at any time, live or frozen. The image includes your edits.
6. **The HUD.** The camera view is a heads-up display of what the reader is doing. The ink it sees
   glows, with its junctions and line ends marked; the readout in the corner shows the state
   (Standby, Tracking while the page moves, Analyzing with a progress bar, Locked with the model,
   time and confidence, Frozen) and the ink statistics; the console strip under the picture logs
   each part, wire and word as it arrives. Every part the reader picks up gets a lock-on reticle and
   a callout with its name, value and a few words on what it does in the circuit ("feedback
   resistor, biases the gates"). The same words show in the inspector when a part is selected and
   as a tooltip over the part in the schematic.

## Development

```bash
npm install
npm start          # Electron app, loads ANTHROPIC_API_KEY from .env.local when present
npm run dev        # plain local server on http://localhost:3457 (browser only; no Desk View there)
npm run build:mac  # dmg + zip into dist/ (no unpacked app is left behind, so Spotlight lists the app once)
npm run install:mac  # build, then replace /Applications/Schemata.app with it and open it
```

Copy `.env.example` to `.env.local` for development. `MOCK_ANALYSIS=1` returns `public/sample.json`
without calling the API. The packaged app ignores `CLAUDE_MODEL` / `CLAUDE_EFFORT` from the shell
that launched it; only the settings file counts.

In a browser there is no Desk View, so the page shows a message. For testing, `window.__cs.feed(canvas)`
pushes any canvas or video into the viewfinder as if it were a camera frame (call it repeatedly so the
page sees a still picture), `window.__cs.scanNow()` forces a read, `window.__cs.state` exposes the state
and `window.__cs.TR` the tracer.

**HUD.** Each part comes back with a `role` (three to seven words on what it does, asked for in
`lib/prompt.js` and part of `CIRCUIT_SCHEMA`), which the callouts over the camera, the inspector and
the schematic tooltips show. `Trace.Tracer.features()` in `public/trace.js` finds the skeleton's line
ends and junctions (by crossing number) for the twinkling marks and the "nodes / ends" counts;
`renderHud`, `hudTick` and `hudLog` in `public/app.js` drive the status block and the console strip,
and `setTags` keeps one callout per part so the lock-on animation runs once, when it first appears.

**Requests.** The page always asks for `want: 'circuit'` (drawing only, the small `CIRCUIT_SCHEMA` in
`lib/schema.js`, which includes each part's `px`/`py` position in the photo for the camera labels). A
live read sends `live: true` and `prior` (the circuit so far) and `api/analyze.js` adds `MERGE_NOTE`;
the shutter sends `prior` without `live`; the fix box sends `circuit` plus `instruction` (`FIX_NOTE`).
Live reads use the main model unless "Live scans → Sonnet" is chosen in Settings (`LIVE_FAST=1`). On a
printed CMOS amplifier page Opus at low effort read the whole circuit in 11 s and Sonnet took 19 s, so
Opus is the default for both.

Every request carries `stream: true`, and the reply is newline-delimited JSON rather than one body:
`{"type":"status"}` (thinking, then writing), then a `component` or `wire` event for each part the
moment the model has finished writing it, then `done` with the whole normalised result (or `error`).
`JsonArrayTap` in `api/analyze.js` pulls the finished objects out of the `components` and `wires` arrays
of the partial JSON as the text streams in. On the printed page the first part arrives about 2 s in and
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
brighter with a moving sweep while a read is in flight; it is also the skeleton shown in the paper before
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
mean's `stackId`, the JPEG at quality 0.92). `deskview stacktest in.jpg out.jpg` proves the mask and the
restart on a file. The app keeps the latest still and takes live reads from it when it belongs to the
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

**Apple's Desk View app, set up by Schemata.** `deskview deskapp --launch --start --zoom out` drives the
Desk View app (`com.apple.DeskCam`, in `/System/Library/CoreServices/Applications`) through the
Accessibility API: it opens it with `open -g` (in the background), clicks through the first-run intro,
presses the View menu's Zoom Out until it greys out and presses Start Desk View, once. Menu items are
found by the identifiers in the app's own menu (`DCADeskViewSetupMenuItemIdentifier`,
`DCAZoomOutMenuItemIdentifier`, …: the same in every language); the setup screen's button by its title,
read in every language from the app's `DCAStrings.loctable`. That button is the proof of the setup
screen; the menu item's title (Start Desk View / Return to Setup) is the second witness, and since that
item toggles, it is pressed at most once a run. The answer is one JSON line (`trusted`, `state`: intro,
setup, started or unknown, `pressed`, `zoomed`, what was found; `--dump` adds the controls it saw).
Without the Accessibility grant it exits 6 and touches nothing. `electron/main.js` runs it as
`desk:assist` when the camera comes up (at most once in 20 s), `desk:assistAsk` puts up the macOS
question and opens the Accessibility list, and the page shows the note under the picture until the grant
is there (`DESK_ASSIST` in the settings file turns the whole thing off). The helper is the app's child,
so the app's grant covers it. `SCHEMATA_SMOKE=assist` runs it once with `--dump` and prints
`SMOKE_ASSIST`.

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

**Desk View window (the fallback, Settings → Picture).** `deskview find` only *finds* the Desk View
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
shell is denied without a prompt. `CIRCUIT_SCANNER_SMOKE=desk` (via `open -n --env …`) runs a hidden launch check
in a throwaway config directory, so it reports no key even when the real app has one.

## Layout

- `electron/main.js` – window, settings storage, runs the camera helper and forwards its frames, or picks the Desk View window for the page's display-media request, starts the local server on a random port
- `native/deskview.swift` – the camera helper: `capture` (Desk View camera → page found with Vision → corners tracked → flattened with Core Image → still frames averaged on the GPU → sharpened → JPEG stream plus stacked stills), `list`, `find` (the Desk View app's window), `warp` (file test), `selftest` (tracking scenes), `stacktest` (stacking on a file), `deskapp` (opens Apple's Desk View app, zooms it out and presses Start through the Accessibility API); needs the Swift toolchain, `npm run build:deskview`
- `native/probe-cameras.swift` – one-off probe of every camera and format on this Mac
- `electron/preload.js` – exposes the settings, camera, Desk View and save-file bridges to the page
- `lib/server.js` – static files + `/api/analyze`
- `api/analyze.js` – Claude call (structured output streamed as part-by-part and word-by-word events, refusal and grammar fallbacks, normalisation; the app asks for `want: 'circuit'` for reads, `describe` for the notes and `chat` for the conversation)
- `lib/prompt.js`, `lib/schema.js` – system prompt and the result, drawing-only, notes and chat schemas
- `public/` – UI: `app.js` (camera frames or the Desk View window, zoom, live reading and merging, layout from the photo, streamed parts shown as ghosts, camera labels, HUD, freeze, editor, notes, conversation, PNG), `trace.js` (ink tracer for the camera glow), `schematic.js` (SVG renderer), styles, demo sample
- `build/` – icon and the signing hook; `scripts/` – dev server and the signing-certificate setup
