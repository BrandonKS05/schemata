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

val decode : Js.Json.t -> t
(** Decode and validate the renderer's export snapshot. *)

val find_pin : component -> string -> point
(** Resolve a canonical pin name, or raise [Invalid_geometry]. *)
