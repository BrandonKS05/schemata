type output = { code : string; warnings : string list }
type context = { origin : Circuit.point; scale : float }

let degrees = function
  | Circuit.R0 -> 0
  | Circuit.R90 -> 90
  | Circuit.R180 -> 180
  | Circuit.R270 -> 270

let decimal value =
  let value = if Float.abs value < 0.00005 then 0. else value in
  let text = Printf.sprintf "%.4f" value in
  let rec trim i = if i > 0 && text.[i - 1] = '0' then trim (i - 1) else i in
  let length = trim (String.length text) in
  let length = if text.[length - 1] = '.' then length - 1 else length in
  String.sub text 0 length

let coordinate context (point : Circuit.point) =
  let x = (point.x -. context.origin.x) *. context.scale in
  let y = (context.origin.y -. point.y) *. context.scale in
  if
    (not (Float.is_finite x && Float.is_finite y))
    || Float.abs x > 200.
    || Float.abs y > 200.
  then
    raise
      (Circuit.Invalid_geometry
         "Diagram coordinates exceed the supported TeX drawing range.");
  Printf.sprintf "(%s,%s)" (decimal x) (decimal y)

let offset (component : Circuit.component) dx dy =
  let x, y =
    match component.rotation with
    | Circuit.R0 -> (dx, dy)
    | Circuit.R90 -> (-.dy, dx)
    | Circuit.R180 -> (-.dx, -.dy)
    | Circuit.R270 -> (dy, -.dx)
  in
  { Circuit.x = component.center.x +. x; y = component.center.y +. y }

let path context points =
  "  \\draw "
  ^ String.concat " -- " (List.map (coordinate context) points)
  ^ ";"

let dot context point =
  Printf.sprintf {|  \fill %s circle[radius=1.4pt];|} (coordinate context point)

let bipole context component symbol =
  let pin name = coordinate context (Circuit.find_pin component name) in
  Printf.sprintf {|  \draw %s to[%s] %s;|} (pin "1") symbol (pin "2")

let symbol_scope context (component : Circuit.component) lines =
  [
    Printf.sprintf {|  \begin{scope}[shift={%s},rotate=%d]|}
      (coordinate context component.center)
      (-degrees component.rotation);
  ]
  @ List.map (fun line -> "    " ^ line) lines
  @ [ {|  \end{scope}|} ]

let named_anchor context component name (pin, anchor) =
  Printf.sprintf {|  \draw (%s.%s) -- %s;|} name anchor
    (coordinate context (Circuit.find_pin component pin))

let native_node context component name options anchors =
  symbol_scope context component
    [
      Printf.sprintf {|\node[%s,transform shape] (%s) at (0,0) {};|} options
        name;
    ]
  @ List.map (named_anchor context component name) anchors

let endpoint_used (circuit : Circuit.t) index pin =
  let matches (endpoint : Circuit.endpoint) =
    endpoint.component = index && endpoint.pin = pin
  in
  List.exists
    (fun (wire : Circuit.wire) -> matches wire.source || matches wire.target)
    circuit.wires

let label context (label : Circuit.label) =
  let text, unicode = Latex_text.escape label.text in
  let anchor =
    match label.anchor with
    | Circuit.Start -> "base west"
    | Circuit.Middle -> "base"
    | Circuit.End -> "base east"
  in
  let size = decimal (label.size *. 4.) in
  let leading = decimal (label.size *. 4.8) in
  let weight = if label.bold then {|\bfseries|} else "" in
  ( Printf.sprintf
      {|  \node[anchor=%s,inner sep=0pt,font={\fontsize{%s}{%s}\selectfont%s}] at %s {%s};|}
      anchor size leading weight
      (coordinate context label.position)
      text,
    unicode )

let component_lines context circuit index (component : Circuit.component) =
  let name = "part" ^ string_of_int index in
  let simple symbol = ([ bipole context component symbol ], false) in
  let node options anchors =
    (native_node context component name options anchors, false)
  in
  let at dx dy = coordinate context (offset component dx dy) in
  let local_path points =
    path context (List.map (fun (x, y) -> offset component x y) points)
  in
  let center = coordinate context component.center in
  match component.kind with
  | Circuit.Resistor -> simple "R"
  | Circuit.Capacitor -> simple "C"
  | Circuit.Polarized_capacitor -> simple "eC"
  | Circuit.Inductor -> simple "L"
  | Circuit.Diode -> simple "D"
  | Circuit.Led -> simple "leD"
  | Circuit.Zener -> simple "zD"
  | Circuit.Battery -> simple "battery"
  | Circuit.Voltage_source -> simple "V"
  | Circuit.Ac_source -> simple "sV"
  | Circuit.Current_source -> simple "I"
  | Circuit.Switch -> simple "nos"
  | Circuit.Lamp -> simple "lamp"
  | Circuit.Fuse -> simple "fuse"
  | Circuit.Voltmeter -> simple "rmeter,t=V"
  | Circuit.Ammeter -> simple "rmeter,t=A"
  | Circuit.Potentiometer ->
      ( [
          bipole context component ("pR,name=" ^ name);
          named_anchor context component name ("w", "wiper");
        ],
        false )
  | Circuit.Opamp ->
      let supplies =
        List.filter
          (fun (pin, _) -> endpoint_used circuit index pin)
          [ ("vp", "up"); ("vn", "down") ]
      in
      node "op amp,noinv input down"
        ([ ("inn", "-"); ("inp", "+"); ("out", "out") ] @ supplies)
  | Circuit.Npn -> node "npn" [ ("b", "B"); ("c", "C"); ("e", "E") ]
  | Circuit.Pnp -> node "pnp,yscale=-1" [ ("b", "B"); ("c", "C"); ("e", "E") ]
  | Circuit.Nmos -> node "nmos" [ ("g", "G"); ("d", "D"); ("s", "S") ]
  | Circuit.Pmos -> node "pmos,yscale=-1" [ ("g", "G"); ("d", "D"); ("s", "S") ]
  | Circuit.Ground -> node "ground" []
  | Circuit.Junction -> ([ dot context component.center ], false)
  | Circuit.Node ->
      ([ Printf.sprintf {|  \coordinate (%s) at %s;|} name center ], false)
  | Circuit.Terminal ->
      ( [
          Printf.sprintf {|  \draw[fill=white] %s circle[radius=1.8pt];|} center;
        ],
        false )
  | Circuit.Supply ->
      ( [
          local_path [ (0., 0.); (0., -4.) ];
          local_path [ (-1.6, -2.6); (1.6, -5.4) ];
        ],
        false )
  | Circuit.Supply_bar ->
      ( [
          local_path [ (0., 0.); (0., -4.) ];
          local_path [ (-2.2, -4.); (2.2, -4.) ];
        ],
        false )
  | Circuit.Supply_circle ->
      ( [
          local_path [ (0., 0.); (0., -3.1) ];
          Printf.sprintf {|  \draw[fill=white] %s circle[radius=0.162cm];|}
            (at 0. (-4.));
        ],
        false )
  | Circuit.Supply_arrow ->
      ([ Printf.sprintf {|  \draw[->] %s -- %s;|} center (at 0. (-4.8)) ], false)
  | Circuit.Other ->
      (* a rectangle the size of the screen box (#386): 5 units tall, as wide as pins 1 and 2 (2 units out from its
         sides) say, and never under today's 8 *)
      let text, unicode = Latex_text.escape component.id in
      let pin1 = Circuit.find_pin component "1" in
      let half =
        Float.max 4.
          (Float.abs (pin1.x -. component.center.x)
          +. Float.abs (pin1.y -. component.center.y)
          -. 2.)
      in
      ( [
          path context [ pin1; offset component (-.half) 0. ];
          path context
            [ Circuit.find_pin component "2"; offset component half 0. ];
          Printf.sprintf {|  \draw[fill=white] %s rectangle %s;|}
            (at (-.half) (-2.5)) (at half 2.5);
          Printf.sprintf
            {|  \node[font=\scriptsize\bfseries,inner sep=0pt] at %s {%s};|}
            center text;
        ],
        unicode )

let origin (circuit : Circuit.t) =
  let points =
    List.map
      (fun (component : Circuit.component) -> component.center)
      circuit.components
    @ List.concat_map (fun (wire : Circuit.wire) -> wire.points) circuit.wires
  in
  match points with
  | [] -> { Circuit.x = 0.; y = 0. }
  | first :: rest ->
      List.fold_left
        (fun (acc : Circuit.point) (p : Circuit.point) ->
          { Circuit.x = min acc.x p.x; y = max acc.y p.y })
        first rest

let generate ~include_annotations (circuit : Circuit.t) =
  let context = { origin = origin circuit; scale = 0.18 } in
  let parts = List.mapi (component_lines context circuit) circuit.components in
  let labels =
    List.concat_map
      (fun (component : Circuit.component) -> component.labels)
      circuit.components
    @ if include_annotations then circuit.labels else []
  in
  let labels = List.map (label context) labels in
  let wires =
    List.filter_map
      (fun (wire : Circuit.wire) ->
        match wire.points with
        | _ :: _ :: _ -> Some (path context wire.points)
        | _ -> None)
      circuit.wires
  in
  let dots = List.map (dot context) circuit.connection_dots in
  let sections =
    [
      [
        {|% Requires \usepackage[american]{circuitikz} in the document preamble.|};
        {|\begin{circuitikz}[american]|};
        {|  \ctikzset{voltage dir/noold,bipoles/length=1.4cm,|};
        {|    sources/symbol/sign rotation/.try=auto}|};
      ];
      wires;
      List.concat_map fst parts;
      dots;
      List.map fst labels;
      [ {|\end{circuitikz}|} ];
    ]
  in
  let warnings =
    circuit.warnings
    @ (if
         List.exists
           (fun (component : Circuit.component) ->
             component.kind = Circuit.Other)
           circuit.components
       then
         [ "Generic symbols are used for unrecognized or custom components." ]
       else [])
    @
    if List.exists snd parts || List.exists snd labels then
      [
        "Some Unicode text may require XeLaTeX or LuaLaTeX and a suitable font.";
      ]
    else []
  in
  {
    code =
      sections
      |> List.filter (fun lines -> lines <> [])
      |> List.map (String.concat "\n")
      |> String.concat "\n\n";
    warnings;
  }
