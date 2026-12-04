type output = { code : string; warnings : string list }

(** Render the snapshot as editable CircuiTikZ, optionally including free text. *)
val generate : include_annotations:bool -> Circuit.t -> output
