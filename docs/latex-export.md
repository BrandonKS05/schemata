# Changing the LaTeX exporter (ocaml/)

The LaTeX export runs in the app as a JavaScript bundle, `public/latex-export.js`, built from the OCaml source in `ocaml/` with Melange (`scripts/build-latex-export.sh`). Only CI has the OCaml toolchain. The **LaTeX exporter** workflow builds the bundle on every pull request that touches `ocaml/` and byte-compares it with the checked-in one. When they differ, the job uploads the built bundle as the `latex-export-bundle` artifact (kept 7 days) and then fails.

The loop for an OCaml change:

1. Change `ocaml/` (and the JavaScript that uses the export, if needed) and push to your pull request's branch.
2. The LaTeX exporter job fails with "public/latex-export.js is not the bundle built from ocaml/". Its message gives the run id.
3. From the repository root, download the built bundle and move it over the checked-in one:

   ```sh
   gh run download <id> -n latex-export-bundle
   mv latex-export.js public/latex-export.js
   ```

   `gh run download` won't overwrite an existing file, so download it into the root first, then move it over. You can find the id with `gh run list --workflow latex-export.yml --branch <branch>`.
4. Commit it with the change, for example `git add public/latex-export.js && git commit -m "LaTeX export bundle, rebuilt in CI"`, and push again.
5. The next run builds the same bundle, the compare passes, and the export tests run against it.

The job only reads: it has `contents: read`, no token, and never commits or pushes. The bundle is committed by the pull request's owner. If the OCaml source isn't formatted, the job fails earlier, on "Verify the OCaml source is formatted". The fix is in the `ocaml-format.patch` inside the `latex-export-results` artifact.

To test the JavaScript side locally against the checked-in bundle, use `LATEX_EXPORT_BUNDLE=public/latex-export.js`.
