"""Browser smoke test for the shipped bundle (requires Python Playwright/Chromium)."""

import argparse
import functools
import http.server
import json
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]


class StaticHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def run(browser, url, screenshot, offline=False):
    context = browser.new_context(viewport={"width": 1200, "height": 850},
                                  permissions=["clipboard-read", "clipboard-write"])
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    if offline:
        html = (ROOT / "public/index.html").read_text(encoding="utf-8")
        css = (ROOT / "public/style.css").read_text(encoding="utf-8")
        html = html.replace('<link rel="stylesheet" href="/style.css">', f"<style>{css}</style>")
        for name in ("trace.js", "schematic.js", "latex-export.js", "app.js"):
            source = (ROOT / "public" / name).read_text(encoding="utf-8")
            source = source.replace("</script", "<\\/script")
            html = html.replace(f'<script src="/{name}"></script>', f"<script>{source}</script>")
        # The offline test uses a clipboard double because about:blank is not a secure origin.
        # The normal HTTP test exercises the actual Clipboard API on localhost.
        clipboard = """<script>
          Object.defineProperty(navigator, 'clipboard', {value: {
            writeText: async text => { window.testClipboard = text; },
            readText: async () => window.testClipboard
          }});
        </script>"""
        page.set_content(html.replace("<head>", "<head>" + clipboard, 1))
    else:
        page.goto(url)
    page.wait_for_function("window.__cs && window.LatexExport")
    dialog = page.locator("#latexDialog")
    button = page.locator("#latexBtn")
    code = page.locator("#latexCode")
    annotations = page.locator("#latexAnnotations")
    copy = page.locator("#latexCopy")
    status = page.locator("#latexStatus")

    button.click()
    expect(page.locator("#toast")).to_have_text("Nothing to export yet")
    expect(dialog).not_to_be_visible()

    sample = json.loads((ROOT / "public/sample.json").read_text(encoding="utf-8"))["circuit"]
    sample["labels"] = [{"text": "Handwritten example 5%", "x": 44, "y": 5, "size": 1}]
    page.evaluate("""circuit => {
      __cs.state.circuit = circuit; __cs.state.live = false;
      document.querySelector('#paper').innerHTML = Schematic.render(circuit).svg;
    }""", sample)
    before = page.evaluate("JSON.stringify(__cs.state.circuit)")
    button.click()
    expect(dialog).to_be_visible()
    expect(code).to_have_attribute("readonly", "")
    expect(annotations).to_be_checked()
    with_text = code.input_value()
    assert r"\begin{circuitikz}[american]" in with_text
    assert r"Handwritten example 5\%" in with_text
    assert page.evaluate("JSON.stringify(__cs.state.circuit)") == before
    annotations.uncheck()
    without_text = code.input_value()
    assert "Handwritten example" not in without_text
    assert "330" in without_text and r"\Omega" in without_text
    annotations.check()
    assert code.input_value() == with_text

    copy.click()
    expect(status).to_have_text("LaTeX copied")
    assert page.evaluate("navigator.clipboard.readText()") == with_text

    # A new live result must not alter the snapshot already being exported.
    page.evaluate("__cs.state.circuit.components.find(c => c.id === 'R1').value = '470 Ω'")
    annotations.uncheck()
    assert code.input_value() == without_text
    annotations.check()
    assert code.input_value() == with_text

    if screenshot:
        expect(page.locator("#toast")).not_to_be_visible(timeout=4000)
        page.screenshot(path=str(screenshot))
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    expect(button).to_be_focused()
    button.click()
    assert "470" in code.input_value() and "330" not in code.input_value()
    page.locator("#latexClose").click()
    expect(dialog).not_to_be_visible()

    # Preserve editing keyboard shortcuts outside the dialog, but not inside it.
    page.evaluate("__cs.state.frozen = true; __cs.state.sel = {kind:'comp', id:'R1'}")
    before = page.evaluate("JSON.stringify(__cs.state.circuit)")
    button.click()
    page.keyboard.press("r")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Backspace")
    assert page.evaluate("JSON.stringify(__cs.state.circuit)") == before
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    assert page.evaluate("__cs.state.sel.id") == "R1"
    old_rotation = page.evaluate("__cs.state.circuit.components.find(c => c.id === 'R1').rotation")
    page.keyboard.press("r")
    assert page.evaluate("__cs.state.circuit.components.find(c => c.id === 'R1').rotation") == (old_rotation + 90) % 360

    # An unresolved wire should produce an explicit warning, without injecting HTML.
    page.evaluate("__cs.state.circuit.wires.push({from:'R1.1',to:'MISSING.1',via:[]})")
    button.click()
    expect(page.locator("#latexWarnings")).to_be_visible()
    assert "MISSING" in page.locator("#latexWarnings").inner_text()
    expect(copy).to_be_enabled()
    # Simulate denied Clipboard API and unavailable legacy copy: keep code selected.
    page.evaluate("""() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('Denied'));
      document.execCommand = () => false;
    }""")
    copy.click()
    expect(status).to_contain_text("Copy unavailable")
    assert page.evaluate("latexCode.selectionEnd - latexCode.selectionStart") == len(code.input_value())
    page.locator("#latexClose").click()

    # Handle an invalid exporter response rather than copying stale code.
    page.evaluate("""() => {
      window.originalGenerate = LatexExport.generate;
      LatexExport.generate = () => ({code:'', warnings:[], error:'Invalid geometry'});
    }""")
    button.click()
    expect(status).to_have_text("Invalid geometry")
    expect(copy).to_be_disabled()
    assert code.input_value() == ""
    page.locator("#latexClose").click()
    page.evaluate("LatexExport.generate = window.originalGenerate")

    # Existing PNG pipeline must still produce real PNG bytes. In the normal
    # server mode also exercise the download button.
    assert page.evaluate("""async () => {
      const blob = await __cs.renderPng();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return Array.from(bytes.slice(0,8)).join(',') === '137,80,78,71,13,10,26,10';
    }""")
    if not offline:
        with page.expect_download() as download:
            page.locator("#pngBtn").click()
        path = download.value.path()
        assert path.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")

    page.set_viewport_size({"width": 390, "height": 650})
    button.click()
    expect(dialog).to_be_visible()
    bounds = dialog.bounding_box()
    assert bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= 390
    assert bounds["y"] >= 0 and bounds["y"] + bounds["height"] <= 650
    page.locator("#latexClose").click()
    assert not errors, errors
    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium", help="Path to an existing Chromium executable")
    parser.add_argument("--screenshot", type=Path)
    parser.add_argument("--offline", action="store_true", help="Inline local assets and use a clipboard test double")
    args = parser.parse_args()
    handler = functools.partial(StaticHandler, directory=str(ROOT / "public"))
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path=args.chromium)
                try:
                    run(browser, f"http://127.0.0.1:{server.server_port}/", args.screenshot, args.offline)
                finally:
                    browser.close()
        finally:
            server.shutdown()
    print("LaTeX browser smoke test passed")


if __name__ == "__main__":
    main()
