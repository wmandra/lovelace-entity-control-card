"""Browser tests for the card, run in Chromium against tests/harness.html.

Usage: python3 tests/run_tests.py   (set CHROME_PATH to use an installed Chrome)
"""
import functools
import http.server
import os
import pathlib
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
failures = []


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
    handler.log_message = lambda *a, **k: None
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def check(name, condition, detail=""):
    print(("PASS  " if condition else "FAIL  ") + name + (f"  [{detail}]" if detail and not condition else ""))
    if not condition:
        failures.append(name)


def run():
    server = serve()
    url = f"http://127.0.0.1:{server.server_address[1]}/tests/harness.html"
    with sync_playwright() as p:
        kwargs = {"args": ["--proxy-bypass-list=127.0.0.1"]}
        if os.environ.get("CHROME_PATH"):
            kwargs["executable_path"] = os.environ["CHROME_PATH"]
            kwargs["args"].append("--no-sandbox")
        browser = p.chromium.launch(**kwargs)
        page = browser.new_page(viewport={"width": 700, "height": 500})
        page.goto(url)

        def js(expr, arg=None):
            return page.evaluate(expr, arg)

        def make(entity, wide=False, **extra):
            js("([c, w]) => window.makeCard(c, w)", [{"type": "custom:entity-control-card", "entity": entity, **extra}, wide])

        sr = "document.querySelector('entity-control-card').shadowRoot"

        def box(sel):
            return js(f"(() => {{ const r = {sr}.querySelector('{sel}').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }})()")

        def tap(sel):
            b = box(sel)
            page.mouse.click(b[0] + b[2] / 2, b[1] + b[3] / 2)
            page.wait_for_timeout(60)

        def kind(entity, **extra):
            make(entity, **extra)
            return js(f"{sr}.querySelector('.tile').className.replace('tile ', '').trim()")

        # 1. Auto behavior by domain
        check("dimmable light is a slider", kind("light.dim") == "slider")
        check("non-dimmable light is a toggle", kind("light.plain") == "toggle")
        check("fan with speed control is a slider", kind("fan.one") == "slider")
        check("fan without speed control is a toggle", kind("fan.basic") == "toggle")
        check("toggle override on a fan with speed", kind("fan.one", control_type="toggle") == "toggle")
        check("switch is a toggle", kind("switch.one") == "toggle")
        check("cover with position is a slider", kind("cover.pos") == "slider")
        check("cover without position is a toggle", kind("cover.nopos") == "toggle")
        check("slider override on a switch falls back to toggle", kind("switch.one", control_type="slider") == "toggle")
        check("toggle override on a dimmable light", kind("light.dim", control_type="toggle") == "toggle")

        # 2. Display
        make("light.dim")
        check("name from friendly_name", js(f"{sr}.querySelector('.name').textContent") == "Dimmer")
        check("light slider shows percent", js(f"{sr}.querySelector('.state').textContent") == "50%")
        check("fill matches the brightness", js(f"{sr}.querySelector('.fill').style.width") == "50%")
        make("light.dim", name="Lamp", show_state=False)
        check("name override and hidden state", js(f"{sr}.querySelector('.name').textContent") == "Lamp" and js(f"{sr}.querySelector('.state').hidden"))
        make("light.color")
        check("fill uses the light's own color", "255,0,0" in js(f"{sr}.querySelector('ha-card').style.getPropertyValue('--fill-color')").replace(" ", ""))
        make("light.gone")
        check("unavailable dims the card", js(f"{sr}.querySelector('ha-card').classList.contains('unavailable')"))
        make("light.nope")
        check("missing entity says so", "not found" in js(f"{sr}.textContent"))

        # 2b. Colors follow the theme's state color variables
        js("document.documentElement.style.cssText = '--state-fan-active-color: rgb(0, 128, 0); --state-light-active-color: rgb(1, 2, 3); --state-active-color: rgb(9, 9, 9); --state-cover-open-color: rgb(7, 7, 7); --state-switch-inactive-color: rgb(5, 5, 5)'")
        def fill_bg():
            return js(f"getComputedStyle({sr}.querySelector('ha-card')).getPropertyValue('--fill-color') && (() => {{ const f = document.createElement('div'); f.style.background = {sr}.querySelector('ha-card').style.getPropertyValue('--fill-color'); document.body.appendChild(f); const c = getComputedStyle(f).backgroundColor; f.remove(); return c; }})()")
        make("fan.one", control_type="slider")
        check("fan fill uses --state-fan-active-color", fill_bg() == "rgb(0, 128, 0)", fill_bg())
        make("light.dim")
        check("light fill uses --state-light-active-color", fill_bg() == "rgb(1, 2, 3)", fill_bg())
        make("cover.pos")
        check("cover uses the state-specific color first", fill_bg() == "rgb(7, 7, 7)", fill_bg())
        make("light.dim", color="rgb(10, 20, 30)")
        check("the color option still wins", fill_bg() == "rgb(10, 20, 30)", fill_bg())
        make("switch.one")
        icon = js(f"(() => {{ const f = document.createElement('div'); f.style.color = {sr}.querySelector('ha-card').style.getPropertyValue('--icon-color'); document.body.appendChild(f); const c = getComputedStyle(f).color; f.remove(); return c; }})()")
        check("an off switch icon uses --state-switch-inactive-color", icon == "rgb(5, 5, 5)", icon)
        js("document.documentElement.style.cssText = ''")

        # 2c. Composable names
        js("""() => { window.states['light.dim'].attributes.friendly_name = 'Great Room Dimmer'; const h = window.makeHass(); h.entities = { 'light.dim': { entity_id: 'light.dim', device_id: 'd1', area_id: null, name: null } }; h.devices = { d1: { name: 'Great Room', area_id: 'a1' } }; h.areas = { a1: { name: 'Main Area', floor_id: 'f1' } }; h.floors = { f1: { name: 'Ground' } }; window.__rich = h; }""")
        def named(name):
            js("([n]) => { const host = document.getElementById('host'); host.innerHTML = ''; const c = document.createElement('entity-control-card'); c.setConfig({entity: 'light.dim', name: n}); host.appendChild(c); c.hass = window.__rich; }", [name])
            return js(f"{sr}.querySelector('.name').textContent")
        check("composable name: area", named([{"type": "area"}]) == "Main Area")
        check("composable name: single object", named({"type": "area"}) == "Main Area")
        check("composable name: device then entity", named([{"type": "device"}, {"type": "entity"}]) == "Great Room Dimmer", named([{"type": "device"}, {"type": "entity"}]))
        check("composable name: floor, area and text", named([{"type": "floor"}, {"type": "area"}, {"type": "text", "text": "Lights"}]) == "Ground Main Area Lights")
        check("composable name without registry data falls back to the friendly name", named([{"type": "area"}]) == "Main Area" and js("(() => { const c = document.querySelector('entity-control-card'); c.hass = window.makeHass(); return c.shadowRoot.querySelector('.name').textContent; })()") == "Great Room Dimmer")
        check("plain string names still work", named("Lamp") == "Lamp")
        js("window.states['light.dim'].attributes.friendly_name = 'Dimmer'")

        # 3. Tap
        make("switch.one")
        tap(".tile")
        check("tap toggles a switch", js("window.calls") == [["homeassistant", "toggle", {"entity_id": "switch.one"}]], js("window.calls"))
        make("cover.pos")
        tap(".tile")
        check("tap toggles a cover with cover.toggle", js("window.calls") == [["cover", "toggle", {"entity_id": "cover.pos"}]], js("window.calls"))
        make("switch.one", tap_action={"action": "none"})
        tap(".tile")
        check("tap_action none does nothing", js("window.calls") == [])
        make("switch.one", tap_action={"action": "more-info"})
        tap(".tile")
        check("other tap actions go to Home Assistant", js("window.actions") and js("window.actions")[0]["action"] == "tap")

        # 4. Slider drag
        make("light.dim", wide=True)
        b = box(".tile")
        y = b[1] + b[3] / 2
        page.mouse.move(b[0] + b[2] * 0.5, y)
        page.mouse.down()
        page.mouse.move(b[0] + b[2] * 0.8, y, steps=6)
        check("dragging previews the value", js(f"{sr}.querySelector('.fill').style.width") in ("80%", "79%", "81%"), js(f"{sr}.querySelector('.fill').style.width"))
        check("no service call while dragging", js("window.calls") == [])
        page.mouse.up()
        calls = js("window.calls")
        check("release sets the brightness", len(calls) == 1 and calls[0][1] == "turn_on" and 78 <= calls[0][2]["brightness_pct"] <= 82, calls)
        check("a drag is not a tap", len(calls) == 1)
        make("light.dim", wide=True)
        b = box(".tile")
        page.mouse.move(b[0] + b[2] * 0.5, y)
        page.mouse.down()
        page.mouse.move(b[0] + 1, y, steps=6)
        page.mouse.up()
        calls = js("window.calls")
        check("dragging to zero turns the light off", len(calls) == 1 and calls[0][1] == "turn_off", calls)

        # 4b. After a drag the fill still animates when the state changes (it used to stay hard-cut)
        make("light.dim", wide=True)
        b = box(".tile")
        page.mouse.move(b[0] + b[2] * 0.5, y)
        page.mouse.down()
        page.mouse.move(b[0] + b[2] * 0.7, y, steps=4)
        page.mouse.up()
        page.wait_for_timeout(1700)
        js("() => { window.states['light.dim'] = {state: 'off', attributes: {friendly_name: 'D', supported_color_modes: ['brightness']}}; document.querySelector('entity-control-card').hass = makeHass(); }")
        page.wait_for_timeout(120)
        mid = js(f"{sr}.querySelector('.fill').getBoundingClientRect().width")
        full = box(".tile")[2]
        op = js(f"parseFloat(getComputedStyle({sr}.querySelector('.fill')).opacity)")
        check("fill animates after a drag (not a hard cut)", 1 < mid < full * 0.8, f"{mid} of {full}")
        check("fill fades as it leaves", 0 < op < 0.55, op)
        js("window.states['light.dim'] = {state: 'on', attributes: {friendly_name: 'Dimmer', brightness: 128, supported_color_modes: ['brightness']}}")

        # 5. Tap on a slider toggles
        make("light.dim")
        tap(".tile")
        check("tap on a light slider toggles", js("window.calls") == [["homeassistant", "toggle", {"entity_id": "light.dim"}]], js("window.calls"))

        # 6. Cover strip
        make("cover.pos", wide=True)
        check("cover shows the end strip", js(f"{sr}.querySelector('.strip') !== null"))
        sw = box(".strip")[2]
        cw = box("ha-card")[2]
        check("strip is about a quarter of the width", abs(sw / cw - 0.25) < 0.02, sw / cw)
        tap(".up")
        tap(".down")
        check("strip buttons open and close fully", js("window.calls") == [["cover", "open_cover", {"entity_id": "cover.pos"}], ["cover", "close_cover", {"entity_id": "cover.pos"}]], js("window.calls"))
        check("cover state shows position", js(f"{sr}.querySelector('.state').textContent") == "Open · 100%", js(f"{sr}.querySelector('.state').textContent"))
        b = box(".tile")
        page.mouse.move(b[0] + b[2] * 0.9, b[1] + 40)
        page.mouse.down()
        page.mouse.move(b[0] + b[2] * 0.3, b[1] + 40, steps=6)
        page.mouse.up()
        calls = js("window.calls")
        check("cover drag sets the position", calls and calls[-1][1] == "set_cover_position" and 25 <= calls[-1][2]["position"] <= 35, calls)
        make("cover.pos", show_controls=False)
        check("end strip can be hidden", js(f"{sr}.querySelector('.strip') === null"))
        make("light.dim")
        check("no strip on lights", js(f"{sr}.querySelector('.strip') === null"))

        # 7. Fan icon animation
        make("fan.one")
        check("fan icon spins while on", js(f"{sr}.querySelector('.icon').classList.contains('spin')"))
        d1 = js(f"{sr}.querySelector('.icon').style.getPropertyValue('--ec-spin')")
        check("spin speed follows the percentage", d1 == "0.943s", d1)
        make("fan.one", icon_animation=False)
        check("animation can be turned off", not js(f"{sr}.querySelector('.icon').classList.contains('spin')"))

        # 7a. The old option names still work.
        make("fan.one", animate=False)
        check("old 'animate' still turns the spin off", not js(f"{sr}.querySelector('.icon').classList.contains('spin')"))
        make("cover.pos", end_buttons=False)
        check("old 'end_buttons' still hides the strip", js(f"!{sr}.querySelector('.strip, .end, .ends') || {sr}.querySelector('.strip, .end, .ends').hidden"))

        # 7b. Fan slider snaps to percentage_step
        make("fan.one", wide=True)
        b = box(".tile")
        y = b[1] + b[3] / 2
        page.mouse.move(b[0] + b[2] * 0.5, y)
        page.mouse.down()
        page.mouse.move(b[0] + b[2] * 0.82, y, steps=6)
        check("fan preview snaps to the step", js(f"{sr}.querySelector('.fill').style.width") == "75%", js(f"{sr}.querySelector('.fill').style.width"))
        page.mouse.up()
        calls = js("window.calls")
        check("fan release sets the snapped percentage", calls == [["fan", "set_percentage", {"entity_id": "fan.one", "percentage": 75}]], calls)
        make("fan.one", wide=True)
        b = box(".tile")
        page.mouse.move(b[0] + b[2] * 0.5, y)
        page.mouse.down()
        page.mouse.move(b[0] + 12, y)
        page.mouse.move(b[0] + b[2] * 0.82, y)
        page.wait_for_timeout(70)
        w = js(f"{sr}.querySelector('.fill').getBoundingClientRect().width")
        full = box(".tile")[2]
        check("a fan slider glides between steps while dragging", full * 0.30 < w < full * 0.74, f"{w} of {full}")
        page.mouse.up()
        js("window.calls.length = 0")
        make("fan.one", wide=True)
        b = box(".tile")
        page.mouse.move(b[0] + b[2] * 0.5, y)
        page.mouse.down()
        page.mouse.move(b[0] + 2, y, steps=6)
        page.mouse.up()
        calls = js("window.calls")
        check("fan dragged to zero turns off", len(calls) == 1 and calls[0][1] == "turn_off", calls)
        make("fan.one")
        js(f"{sr}.querySelector('.tile').dispatchEvent(new KeyboardEvent('keydown', {{key: 'ArrowRight'}}))")
        calls = js("window.calls")
        check("fan arrow key moves one step", calls and calls[0][2]["percentage"] == 75, calls)

        # 8. Hold
        make("switch.one", hold_action={"action": "more-info"})
        b = box(".tile")
        page.mouse.move(b[0] + 20, b[1] + 20)
        page.mouse.down()
        page.wait_for_timeout(700)
        page.mouse.up()
        check("hold dispatches the hold action", js("window.actions") and js("window.actions")[0]["action"] == "hold", js("window.actions"))
        check("a hold is not also a tap", js("window.calls") == [])
        make("switch.one")
        b = box(".tile")
        page.mouse.move(b[0] + 20, b[1] + 20)
        page.mouse.down()
        page.wait_for_timeout(700)
        page.mouse.up()
        check("hold does nothing by default (and still counts as a tap)", js("window.actions") == [])

        # 9. Keyboard
        make("light.dim")
        js(f"{sr}.querySelector('.tile').dispatchEvent(new KeyboardEvent('keydown', {{key: 'ArrowRight'}}))")
        calls = js("window.calls")
        check("arrow keys adjust a slider", calls and calls[0][2]["brightness_pct"] == 55, calls)

        # 10. Height and validation
        make("switch.one", height=64)
        check("numeric height means pixels", abs(box("ha-card")[3] - 64) < 1, box("ha-card")[3])
        for bad in [{"type": "x"}, {"type": "x", "entity": "light.a", "control_type": "wild"}]:
            err = js("(c) => { try { document.createElement('entity-control-card').setConfig(c); return ''; } catch (e) { return e.message; } }", bad)
            check("rejects " + str(bad), err != "", err)

        # 11. Editor
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', entity: 'cover.pos'}); document.body.appendChild(e); window.__ed = e; window.__out = null; e.addEventListener('config-changed', ev => window.__out = ev.detail.config); }""")
        names = js("window.__ed._form.schema.flatMap(g => g.schema ? g.schema.map(s => s.name) : [g.name])")
        check("editor shows cover options for a cover", "show_controls" in names and "icon_animation" not in names, names)
        data = js("window.__ed._form.data")
        check("editor shows defaults", data["control_type"] == "auto" and data["height"] == "100px" and data["show_state"] is True, data)
        js("window.__ed._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {entity: 'cover.pos', control_type: 'auto', height: '100px', show_state: false, show_icon: true, show_controls: false, tap_action: {action: 'toggle'}, hold_action: {action: 'none'}}}}))")
        out = js("window.__out")
        check("editor stores only changed options", out == {"type": "custom:entity-control-card", "entity": "cover.pos", "show_state": False, "show_controls": False}, out)

        # 11b. Editor: groups, control type always offered, old names migrate.
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', entity: 'switch.one', animate: false, end_buttons: false}); document.body.appendChild(e); window.__ed2 = e; window.__out2 = null; e.addEventListener('config-changed', ev => window.__out2 = ev.detail.config); }""")
        top = js("window.__ed2._form.schema.map(g => g.title || g.name)")
        check("editor groups: Features, Appearance, Interactions", top == ["entity", "name", "icon", "control_type", "Features", "Appearance", "Interactions"], top)
        check("editor groups start collapsed", js("window.__ed2._form.schema.filter(g => g.schema).every(g => !g.expanded)"))
        d2 = js("window.__ed2._form.data")
        check("old names show under the new ones", d2["icon_animation"] is False and d2["show_controls"] is False and "animate" not in d2 and "end_buttons" not in d2, d2)
        js("window.__ed2._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed2._form.data, show_state: false}}}))")
        o2 = js("window.__out2")
        check("saving moves the old names to the new ones", "animate" not in o2 and "end_buttons" not in o2 and o2.get("icon_animation") is False and o2.get("show_controls") is False, o2)

        browser.close()
    server.shutdown()
    print()
    print("FAILED: " + ", ".join(failures) if failures else "All checks passed")
    raise SystemExit(1 if failures else 0)


if __name__ == "__main__":
    run()
