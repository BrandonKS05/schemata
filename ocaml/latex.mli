type output = { code : string; warnings : string list }

val generate : include_annotations:bool -> Circuit.t -> output
(** Render the snapshot as editable CircuiTikZ, optionally including free text.
*)
