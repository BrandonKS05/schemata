'use strict';
// JSON schema for one analysis result. The API sends it as a structured-output
// format, so every object has additionalProperties:false and lists all of its
// properties as required. lib/prompt.js explains the conventions to the model
// and public/schematic.js draws the `circuit` part.

const COMPONENT_TYPES = [
  'resistor', 'potentiometer', 'capacitor', 'capacitor_polarized', 'inductor',
  'diode', 'led', 'zener', 'battery', 'voltage_source', 'ac_source', 'current_source',
  'ground', 'switch', 'lamp', 'fuse', 'voltmeter', 'ammeter',
  'opamp', 'npn', 'pnp', 'nmos', 'pmos', 'junction', 'node', 'terminal',
  'supply', 'supply_bar', 'supply_circle', 'supply_arrow', 'other',
];

const str = { type: 'string' };
const num = { type: 'number' };
const int = { type: 'integer' };
const arr = (items) => ({ type: 'array', items });
const obj = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

const point = obj({ x: num, y: num });

// Kept deliberately small: the API compiles this schema into a grammar and
// rejects large ones. `type` and `rotation` are plain values here; the prompt
// lists the allowed component types and the renderer falls back for unknown ones.
const component = obj({
  id: str,
  type: str,
  value: str,
  x: num,
  y: num,
  rotation: int,
  notes: str,
});
// Drawing-only requests use this smaller schema, which has room for where each part sits in the
// photo (`px`, `py` as fractions of its width and height) so the camera view can label the parts,
// and a `role`: the few words the camera readout shows under each part. `unclear` says what the model could not read
// for sure ("" when nothing), so the app can ask the user to check it.
const placedComponent = obj({
  id: str,
  type: str,
  value: str,
  x: num,
  y: num,
  rotation: int,
  notes: str,
  px: num,
  py: num,
  role: str,
  unclear: str,
});

const wire = obj({ from: str, to: str, via: arr(point) });
// The page's other writing (titles, notes, equations), asked for only when the Words switch is on; `px`/`py`
// place it in the photo like a part.
const freeText = obj({ text: str, x: num, y: num, size: num, px: num, py: num });
// `labels` is left out on purpose: with it the schema exceeds the API's grammar size limit.
const circuit = obj({ components: arr(component), wires: arr(wire) });

const part = obj({ ref: str, name: str, value: str, qty: int, notes: str });
const fact = obj({ label: str, value: str, how: str });
// Nets are derived from the wires in the browser (public/schematic.js), so they are not requested here.
const analysis = obj({ facts: arr(fact), observations: arr(str), warnings: arr(str) });

const resistor = obj({
  bands: arr(str),
  band_count: int,
  value_ohms: num,
  value_text: str,
  tolerance: str,
  temp_coefficient: str,
  e_series: str,
  reading_note: str,
});

const identified = obj({ name: str, type: str, marking: str, location: str, purpose: str });
const board = obj({ board_type: str, likely_function: str, identified: arr(identified) });

const CIRCUIT_SCHEMA = obj({
  kind: { type: 'string', enum: ['schematic', 'resistor', 'board', 'unclear'] },
  title: str,
  summary: str,
  confidence: num,
  circuit: obj({ components: arr(placedComponent), wires: arr(wire), labels: arr(freeText) }),
});
// The first read of a held picture, lean: only what the app uses from it. The parts come first so they stream as soon
// as the thinking is done; no grid x/y (the layout comes from px/py), no wire corner points (the renderer routes the
// wires), no notes and no summary. api/analyze.js fills the missing fields back in.
const FIRST_READ_SCHEMA = obj({
  circuit: obj({
    components: arr(obj({ id: str, type: str, value: str, rotation: int, px: num, py: num, role: str, unclear: str })),
    wires: arr(obj({ from: str, to: str })),
    labels: arr(freeText),
  }),
  kind: { type: 'string', enum: ['schematic', 'resistor', 'board', 'unclear'] },
  title: str,
  confidence: num,
});
// After the shutter: a paragraph about the picture, and, when the page asks something (a problem to solve, a
// question), the question and its worked answer.
const DESCRIBE_SCHEMA = obj({ description: str, question: str, answer: str });
// The conversation under the schematic: a reply, and, when the message asked for a change, the changed circuit.
const CHAT_SCHEMA = obj({
  reply: str,
  changed: { type: 'boolean' },
  circuit: obj({ components: arr(placedComponent), wires: arr(wire), labels: arr(freeText) }),
});

const RESULT_SCHEMA = obj({
  kind: { type: 'string', enum: ['schematic', 'resistor', 'board', 'unclear'] },
  title: str,
  summary: str,
  confidence: num,
  circuit,
  parts: arr(part),
  analysis,
  resistor,
  board,
});

module.exports = { RESULT_SCHEMA, CIRCUIT_SCHEMA, FIRST_READ_SCHEMA, DESCRIBE_SCHEMA, CHAT_SCHEMA, COMPONENT_TYPES };
