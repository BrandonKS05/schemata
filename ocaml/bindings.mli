(** Return a JSON object with [code], [warnings] and a nullable [error]. *)
val generate : Js.Json.t -> bool -> Js.Json.t
