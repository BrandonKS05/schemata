#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
(cd ocaml && opam exec -- dune build @melange)
npm exec --yes --package=esbuild@0.25.12 -- esbuild \
  ocaml/_build/default/output/bindings.js --bundle --platform=browser \
  --format=iife --global-name=LatexExport --target=es2020 \
  --outfile=ocaml/_build/latex-export.js
