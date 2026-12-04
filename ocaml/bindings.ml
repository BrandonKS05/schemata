let response ~code ~warnings ~error =
  Js.Json.object_
    (Js.Dict.fromList
       [
         ("code", Js.Json.string code);
         ("warnings", Js.Json.stringArray (Array.of_list warnings));
         ("error", error);
       ])

let generate geometry include_annotations =
  try
    let circuit = Circuit.decode geometry in
    if
      circuit.components = []
      && ((not include_annotations) || circuit.labels = [])
    then
      response ~code:"" ~warnings:circuit.warnings
        ~error:(Js.Json.string "There is no schematic to export.")
    else
      let result = Latex.generate ~include_annotations circuit in
      response ~code:result.code ~warnings:result.warnings ~error:Js.Json.null
  with Circuit.Invalid_geometry message ->
    response ~code:"" ~warnings:[] ~error:(Js.Json.string message)
