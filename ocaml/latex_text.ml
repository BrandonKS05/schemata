(* JavaScript strings use UTF-16; advance by a full Unicode code point. *)
external code_point_at : string -> int -> int = "codePointAt" [@@mel.send]

let replacement = function
  | 0x23 -> Some {|\#|}
  | 0x24 -> Some {|\$|}
  | 0x25 -> Some {|\%|}
  | 0x26 -> Some {|\&|}
  | 0x5c -> Some {|\textbackslash{}|}
  | 0x5e -> Some {|\textasciicircum{}|}
  | 0x5f -> Some {|\_|}
  | 0x7b -> Some {|\{|}
  | 0x7d -> Some {|\}|}
  | 0x7e -> Some {|\textasciitilde{}|}
  | 0x3c -> Some {|\textless{}|}
  | 0x3e -> Some {|\textgreater{}|}
  | 0x0a | 0x0d | 0x09 | 0xa0 | 0x202f -> Some " "
  | 0x03a9 | 0x2126 -> Some {|\ensuremath{\Omega}|}
  | 0x00b5 | 0x03bc -> Some {|\ensuremath{\mu}|}
  | 0x00b0 -> Some {|\ensuremath{^{\circ}}|}
  | 0x00b1 -> Some {|\ensuremath{\pm}|}
  | 0x00d7 -> Some {|\ensuremath{\times}|}
  | 0x00f7 -> Some {|\ensuremath{\div}|}
  | 0x2212 -> Some {|\ensuremath{-}|}
  | 0x221e -> Some {|\ensuremath{\infty}|}
  | 0x2192 -> Some {|\ensuremath{\rightarrow}|}
  | 0x2190 -> Some {|\ensuremath{\leftarrow}|}
  | 0x03b1 -> Some {|\ensuremath{\alpha}|}
  | 0x03b2 -> Some {|\ensuremath{\beta}|}
  | 0x03b3 -> Some {|\ensuremath{\gamma}|}
  | 0x03b4 -> Some {|\ensuremath{\delta}|}
  | 0x0394 -> Some {|\ensuremath{\Delta}|}
  | 0x03b5 -> Some {|\ensuremath{\epsilon}|}
  | 0x03b8 -> Some {|\ensuremath{\theta}|}
  | 0x03bb -> Some {|\ensuremath{\lambda}|}
  | 0x03c0 -> Some {|\ensuremath{\pi}|}
  | 0x03c1 -> Some {|\ensuremath{\rho}|}
  | 0x03c3 -> Some {|\ensuremath{\sigma}|}
  | 0x03c4 -> Some {|\ensuremath{\tau}|}
  | 0x03c6 -> Some {|\ensuremath{\phi}|}
  | 0x03c9 -> Some {|\ensuremath{\omega}|}
  | 0x2260 -> Some {|\ensuremath{\ne}|}
  | 0x2264 -> Some {|\ensuremath{\le}|}
  | 0x2265 -> Some {|\ensuremath{\ge}|}
  | 0x2248 -> Some {|\ensuremath{\approx}|}
  | 0x221a -> Some {|\ensuremath{\surd}|}
  | 0x00b2 -> Some {|\ensuremath{^{2}}|}
  | 0x00b3 -> Some {|\ensuremath{^{3}}|}
  | 0x2070 -> Some {|\ensuremath{^{0}}|}
  | 0x00b9 -> Some {|\ensuremath{^{1}}|}
  | n when n >= 0x2074 && n <= 0x2079 ->
      Some (Printf.sprintf {|\ensuremath{^{%d}}|} (n - 0x2070))
  | n when n >= 0x2080 && n <= 0x2089 ->
      Some (Printf.sprintf {|\ensuremath{_{%d}}|} (n - 0x2080))
  | 0x2018 | 0x2019 -> Some "'"
  | 0x201c -> Some "``"
  | 0x201d -> Some "''"
  | 0x2013 -> Some "--"
  | 0x2014 -> Some "---"
  | n when n < 32 || (n >= 127 && n < 160) -> Some " "
  | _ -> None

let escape text =
  let length = String.length text in
  let buffer = Buffer.create length in
  let rec loop index unicode =
    if index >= length then (Buffer.contents buffer, unicode)
    else
      let code = code_point_at text index in
      let width = if code > 0xffff then 2 else 1 in
      match replacement code with
      | Some value ->
          Buffer.add_string buffer value;
          loop (index + width) unicode
      | None ->
          Buffer.add_string buffer (String.sub text index width);
          loop (index + width) (unicode || code > 127)
  in
  loop 0 false
