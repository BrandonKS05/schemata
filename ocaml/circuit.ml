type point = { x : float; y : float }
type rotation = R0 | R90 | R180 | R270
type anchor = Start | Middle | End

type kind =
  | Resistor
  | Potentiometer
  | Capacitor
  | Polarized_capacitor
  | Inductor
  | Diode
  | Led
  | Zener
  | Battery
  | Voltage_source
  | Ac_source
  | Current_source
  | Ground
  | Switch
  | Lamp
  | Fuse
  | Voltmeter
  | Ammeter
  | Opamp
  | Npn
  | Pnp
  | Nmos
  | Pmos
  | Junction
  | Node
  | Terminal
  | Supply
  | Supply_bar
  | Supply_circle
  | Supply_arrow
  | Other

type pin = { name : string; position : point }

type label = {
  text : string;
  position : point;
  size : float;
  anchor : anchor;
  bold : bool;
}

type component = {
  id : string;
  kind : kind;
  center : point;
  rotation : rotation;
  pins : pin list;
  labels : label list;
}

type endpoint = { component : int; pin : string }
type wire = { source : endpoint; target : endpoint; points : point list }

type t = {
  components : component list;
  wires : wire list;
  connection_dots : point list;
  labels : label list;
  warnings : string list;
}

exception Invalid_geometry of string

let invalid path expected =
  raise (Invalid_geometry (path ^ ": expected " ^ expected))

let require decoder expected path json =
  match decoder json with Some value -> value | None -> invalid path expected

let field name path json =
  let fields = require Js.Json.decodeObject "object" path json in
  match Js.Dict.get fields name with
  | Some value -> value
  | None -> invalid (path ^ "." ^ name) "field"

let get decoder name path json =
  decoder (path ^ "." ^ name) (field name path json)

let string = require Js.Json.decodeString "string"
let boolean = require Js.Json.decodeBoolean "boolean"

let number path json =
  let value = require Js.Json.decodeNumber "number" path json in
  if not (Float.is_finite value) then invalid path "finite number";
  value

let integer path json =
  let value = number path json in
  if value < 0. || value > 2147483647. || Float.floor value <> value then
    invalid path "nonnegative integer";
  int_of_float value

let list decoder path json =
  require Js.Json.decodeArray "array" path json
  |> Array.to_list
  |> List.mapi (fun i value -> decoder (Printf.sprintf "%s[%d]" path i) value)

let point path json =
  { x = get number "x" path json; y = get number "y" path json }

let rotation path json =
  match integer path json with
  | 0 -> R0
  | 90 -> R90
  | 180 -> R180
  | 270 -> R270
  | _ -> invalid path "rotation 0, 90, 180 or 270"

let anchor path json =
  match string path json with
  | "start" -> Start
  | "middle" -> Middle
  | "end" -> End
  | _ -> invalid path "text anchor"

let kind path json =
  match string path json with
  | "resistor" -> Resistor
  | "potentiometer" -> Potentiometer
  | "capacitor" -> Capacitor
  | "capacitor_polarized" -> Polarized_capacitor
  | "inductor" -> Inductor
  | "diode" -> Diode
  | "led" -> Led
  | "zener" -> Zener
  | "battery" -> Battery
  | "voltage_source" -> Voltage_source
  | "ac_source" -> Ac_source
  | "current_source" -> Current_source
  | "ground" -> Ground
  | "switch" -> Switch
  | "lamp" -> Lamp
  | "fuse" -> Fuse
  | "voltmeter" -> Voltmeter
  | "ammeter" -> Ammeter
  | "opamp" -> Opamp
  | "npn" -> Npn
  | "pnp" -> Pnp
  | "nmos" -> Nmos
  | "pmos" -> Pmos
  | "junction" -> Junction
  | "node" -> Node
  | "terminal" -> Terminal
  | "supply" -> Supply
  | "supply_bar" -> Supply_bar
  | "supply_circle" -> Supply_circle
  | "supply_arrow" -> Supply_arrow
  | "other" -> Other
  | _ -> invalid path "normalized component type"

let pin path json =
  { name = get string "name" path json; position = point path json }

let label path json =
  let size = get number "size" path json in
  if size <= 0. || size > 6. then
    invalid (path ^ ".size") "label size between 0 and 6";
  {
    text = get string "text" path json;
    position = point path json;
    size;
    anchor = get anchor "anchor" path json;
    bold = get boolean "bold" path json;
  }

let component path json =
  {
    id = get string "id" path json;
    kind = get kind "type" path json;
    center = point path json;
    rotation = get rotation "rotation" path json;
    pins = get (list pin) "pins" path json;
    labels = get (list label) "labels" path json;
  }

let endpoint path json =
  {
    component = get integer "component" path json;
    pin = get string "pin" path json;
  }

let wire path json =
  {
    source = get endpoint "from" path json;
    target = get endpoint "to" path json;
    points = get (list point) "points" path json;
  }

let find_pin component name =
  match
    List.find_opt (fun pin -> String.equal pin.name name) component.pins
  with
  | Some pin -> pin.position
  | None -> invalid ("component " ^ component.id) ("pin " ^ name)

let required_pins = function
  | Potentiometer -> [ "1"; "2"; "w" ]
  | Opamp -> [ "inn"; "inp"; "out"; "vp"; "vn" ]
  | Npn | Pnp -> [ "b"; "c"; "e" ]
  | Nmos | Pmos -> [ "g"; "d"; "s" ]
  | Ground | Junction | Node | Terminal | Supply | Supply_bar | Supply_circle
  | Supply_arrow ->
      [ "1" ]
  | _ -> [ "1"; "2" ]

let validate circuit =
  let components = Array.of_list circuit.components in
  let position endpoint =
    if endpoint.component >= Array.length components then
      invalid "wire endpoint" "existing component";
    find_pin components.(endpoint.component) endpoint.pin
  in
  (* Routing suppresses consecutive points within 0.01 grid units. *)
  let same_point a b =
    Float.abs (a.x -. b.x) <= 0.011 && Float.abs (a.y -. b.y) <= 0.011
  in
  List.iter
    (fun component ->
      let actual = List.map (fun pin -> pin.name) component.pins in
      if
        List.sort String.compare actual
        <> List.sort String.compare (required_pins component.kind)
      then invalid ("component " ^ component.id) "canonical pins")
    circuit.components;
  List.iter
    (fun wire ->
      match wire.points with
      | first :: rest ->
          let last = List.fold_left (fun _ point -> point) first rest in
          if
            not
              (same_point first (position wire.source)
              && same_point last (position wire.target))
          then invalid "wire" "path matching endpoint positions"
      | _ -> invalid "wire" "at least one path point")
    circuit.wires

let decode json =
  let path = "geometry" in
  let circuit =
    {
      components = get (list component) "components" path json;
      wires = get (list wire) "wires" path json;
      connection_dots = get (list point) "connectionDots" path json;
      labels = get (list label) "labels" path json;
      warnings = get (list string) "warnings" path json;
    }
  in
  validate circuit;
  circuit
