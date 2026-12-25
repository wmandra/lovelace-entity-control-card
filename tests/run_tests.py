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
        # Every kind of tile fills with its color while it is on.
        w = lambda: js(f"(() => {{ const f = {sr}.querySelector('.fill'); if (!f) return null; const t = {sr}.querySelector('.tile').getBoundingClientRect().width; return Math.round(f.getBoundingClientRect().width / t * 100) + '%'; }})()")
        off = lambda: js(f"{sr}.querySelector('.fill') && {sr}.querySelector('.fill').classList.contains('off')")
        make("switch.rain")
        check("a switch that is on is filled all the way across", w() == "100%" and not off(), (w(), off()))
        make("switch.main")
        check("a switch that is off is faded out, not wiped out", w() == "100%" and off() and js(f"getComputedStyle({sr}.querySelector('.fill')).opacity") == "0", (w(), off()))
        # disable_state_style: always the inactive look
        icol = lambda: js(f"{sr}.querySelector('ha-card').style.getPropertyValue('--icon-color')")
        make("switch.main")
        inactive_icon = icol()
        make("switch.rain", disable_state_style=True)
        check("disable_state_style: an on switch has no fill and the inactive icon", off() and icol() == inactive_icon and "on" not in js(f"{sr}.querySelector('ha-card').className").split(), (off(), icol(), inactive_icon))
        make("light.dim", disable_state_style=True)
        check("disable_state_style: a dimmer has no fill but still shows its level", off() and js(f"{sr}.querySelector('.state').textContent") == "50%", (off(), js(f"{sr}.querySelector('.state').textContent")))
        make("switch.rain", disable_state_style=False)
        check("disable_state_style false changes nothing", not off())
        make("switch.rain", color="rgb(1, 2, 3)")
        check("the color option sets the fill of a toggle tile", "1, 2, 3" in js(f"{sr}.querySelector('ha-card').style.getPropertyValue('--fill-color')"), js(f"{sr}.querySelector('ha-card').style.getPropertyValue('--fill-color')"))
        check("there is no separate on highlight any more", "background-on" not in js(f"{sr}.querySelector('style').textContent"))
        make("input_select.scene")
        check("the option list tile has no fill", js(f"{sr}.querySelector('.fill')") is None)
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

        # 2b2. A hidden icon takes no room
        for extra in ({"show_icon": False}, {"icon": "none"}):
            make("switch.one", **extra)
            gap = js(f"(() => {{ const r = {sr}; const tile = r.querySelector('.tile').getBoundingClientRect(); const name = r.querySelector('.name').getBoundingClientRect(); return [Math.round(name.left - tile.left), getComputedStyle(r.querySelector('.icon')).display]; }})()")
            check(f"a hidden icon ({list(extra)[0]}) takes no space: the name starts at the 16px padding", gap == [16, "none"], gap)
        make("switch.one")
        shown = js(f"getComputedStyle({sr}.querySelector('.icon')).display")
        check("a shown icon keeps its box", shown == "flex", shown)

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
        # Tap ripple: from the tap to the edges, then the fill follows
        make("switch.one")
        b = box(".tile")
        page.mouse.click(b[0] + 20, b[1] + 15)
        page.wait_for_timeout(60)
        rip = js(f"(() => {{ const r = {sr}.querySelector('.rip'); if (!r) return null; const t = {sr}.querySelector('.tile').getBoundingClientRect(); const q = r.getBoundingClientRect(); return {{ cx: Math.round(q.left + q.width / 2 - t.left), cy: Math.round(q.top + q.height / 2 - t.top), w: Math.round(parseFloat(r.style.width)), tw: Math.round(t.width), th: Math.round(t.height) }}; }})()")
        check("a tap starts a ripple at the tap point", rip is not None and abs(rip["cx"] - 20) <= 2 and abs(rip["cy"] - 15) <= 2, rip)
        check("the ripple reaches the farthest corner", rip is not None and rip["w"] >= 2 * int(((rip["tw"] - 20) ** 2 + (rip["th"] - 15) ** 2) ** 0.5), rip)
        page.wait_for_timeout(700)
        make("switch.rain")
        tap(".tile")
        check("a tile that is on waits 0.3 s for the ripple before its fill moves", js(f"getComputedStyle({sr}.querySelector('.fill')).transitionDelay").split(",")[0].strip() == "0.3s", js(f"getComputedStyle({sr}.querySelector('.fill')).transitionDelay"))
        make("switch.main")
        tap(".tile")
        check("a tile that is off does not wait", js(f"getComputedStyle({sr}.querySelector('.fill')).transitionDelay").split(",")[0].strip() == "0s", js(f"getComputedStyle({sr}.querySelector('.fill')).transitionDelay"))
        page.wait_for_timeout(700)
        check("the ripple removes itself", js(f"{sr}.querySelector('.rip')") is None)
        make("switch.one", tap_action={"action": "none"})
        page.mouse.click(b[0] + 20, b[1] + 15)
        page.wait_for_timeout(60)
        check("no ripple when the tap does nothing", js(f"{sr}.querySelector('.rip')") is None)
        make("light.dim")
        b = box(".tile")
        page.mouse.move(b[0] + 20, b[1] + 50)
        page.mouse.down()
        page.mouse.move(b[0] + 120, b[1] + 50, steps=5)
        page.mouse.up()
        page.wait_for_timeout(60)
        check("dragging a slider does not ripple", js(f"{sr}.querySelector('.rip')") is None)
        page.emulate_media(reduced_motion="reduce")
        make("switch.one")
        tap(".tile")
        check("no ripple when the device asks for reduced motion", js(f"{sr}.querySelector('.rip')") is None)
        page.emulate_media(reduced_motion="no-preference")
        make("switch.one")
        page.focus("body")
        js(f"{sr}.querySelector('.tile').dispatchEvent(new KeyboardEvent('keydown', {{ key: 'Enter', bubbles: true }}))")
        page.wait_for_timeout(60)
        check("Enter ripples from the middle of the tile", js(f"!!{sr}.querySelector('.rip')"))
        make("lock.front")
        tap(".tile")
        check("tap unlocks a locked lock", js("window.calls") == [["lock", "unlock", {"entity_id": "lock.front"}]], js("window.calls"))
        js("window.states['lock.front'].state = 'unlocked'")
        js("window.calls.length = 0")
        tap(".tile")
        check("tap locks an unlocked lock", js("window.calls") == [["lock", "lock", {"entity_id": "lock.front"}]], js("window.calls"))
        js("window.states['lock.front'].state = 'locked'")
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

        # 11b. Editor: groups, control type always offered, 
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', entity: 'switch.one', icon_animation: false, show_controls: false}); document.body.appendChild(e); window.__ed2 = e; window.__out2 = null; e.addEventListener('config-changed', ev => window.__out2 = ev.detail.config); }""")
        top = js("window.__ed2._form.schema.map(g => g.title || g.name)")
        check("editor groups: Features, Appearance, Interactions", top == ["entity", "name", "icon", "secondary", "control_type", "Features", "Appearance", "Interactions"], top)
        check("editor groups start collapsed", js("window.__ed2._form.schema.filter(g => g.schema).every(g => !g.expanded)"))
        d2 = js("window.__ed2._form.data")
        check("the saved options show in the form", d2["icon_animation"] is False and d2["show_controls"] is False, d2)
        js("window.__ed2._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed2._form.data, show_state: false}}}))")
        o2 = js("window.__out2")
        check("saving keeps the options", o2.get("icon_animation") is False and o2.get("show_controls") is False, o2)

        # 12. Climate
        def txt(sel):
            return js(f"{sr}.querySelector('{sel}').textContent")

        def count(sel):
            return js(f"{sr}.querySelectorAll('{sel}').length")

        make("climate.heat")
        check("climate shows the current temperature", txt(".big") == "72°", txt(".big"))
        check("climate secondary shows action and setpoint", txt(".state") == "Heating to 70°", txt(".state"))
        check("climate has a strip with two setpoint buttons", count(".strip button") == 2)
        tap(".tile")
        check("climate tap opens more-info by default", js("window.actions") and js("window.actions")[0]["config"]["tap_action"]["action"] == "more-info" and js("window.calls") == [])
        make("climate.heat")
        tap(".strip button[data-key=plus]")
        check("setpoint shows the new value at once", txt(".state") == "Heating to 71°", txt(".state"))
        check("no call before the taps stop", js("window.calls") == [])
        tap(".strip button[data-key=plus]")
        page.wait_for_timeout(900)
        check("taps add up into one call", js("window.calls") == [["climate", "set_temperature", {"entity_id": "climate.heat", "temperature": 72}]], js("window.calls"))
        make("climate.heat")
        for _ in range(4):
            tap(".strip button[data-key=plus]")
        page.wait_for_timeout(900)
        check("setpoint stops at max_temp", js("window.calls")[-1][2]["temperature"] == 72, js("window.calls"))
        make("climate.heat", controls={"type": "setpoint", "step": 2})
        tap(".strip button[data-key=minus]")
        page.wait_for_timeout(900)
        check("controls.step sets the step", js("window.calls")[-1][2]["temperature"] == 68, js("window.calls"))
        make("climate.off")
        tap(".strip button[data-key=plus]")
        page.wait_for_timeout(900)
        check("an off thermostat shows Off and its buttons do nothing", txt(".state") == "Off" and js("window.calls") == [] and js(f"{sr}.querySelector('.strip button').classList.contains('disabled')"))
        make("climate.dual")
        check("a range shows both setpoints", txt(".state") == "Idle · 68°–74°", txt(".state"))
        tap(".strip button[data-key=plus]")
        page.wait_for_timeout(900)
        check("a range moves as a whole", js("window.calls") == [["climate", "set_temperature", {"entity_id": "climate.dual", "target_temp_low": 69, "target_temp_high": 75}]], js("window.calls"))

        make("climate.heat", controls={"type": "modes"})
        check("mode buttons: one per supported mode, in a grid when more than three", count(".strip button") == 4 and js(f"{sr}.querySelector('.strip').classList.contains('cols2')"))
        check("the current mode is highlighted", js(f"{sr}.querySelector('.strip button.active').dataset.key") == "mode-heat")
        tap(".strip button[data-key=mode-cool]")
        check("a mode button sets the mode", js("window.calls") == [["climate", "set_hvac_mode", {"entity_id": "climate.heat", "hvac_mode": "cool"}]], js("window.calls"))
        make("climate.heat", controls={"type": "modes", "modes": ["heat", "fan_only", "off"]})
        keys = js(f"[...{sr}.querySelectorAll('.strip button')].map(b => b.dataset.key)")
        check("modes lists only supported modes, in the order given", keys == ["mode-heat", "mode-off"], keys)

        make("climate.heat", controls={"type": "switches", "entities": ["switch.rain", {"entity": "switch.main", "icon": "mdi:shower", "name": "Main shower head"}]})
        check("switch buttons: one per entity", count(".strip button") == 2)
        check("an on switch is highlighted", js(f"{sr}.querySelector('.strip button[data-key=\"switch-switch.rain\"]').classList.contains('active')"))
        check("a switch button can be named", js(f"{sr}.querySelector('.strip button[data-key=\"switch-switch.main\"]').getAttribute('aria-label')") == "Main shower head")
        tap('.strip button[data-key="switch-switch.main"]')
        check("a switch button toggles its entity", js("window.calls") == [["homeassistant", "toggle", {"entity_id": "switch.main"}]], js("window.calls"))

        make("climate.heat", controls="none")
        check("controls: none hides the strip", count(".strip") == 0)
        make("climate.heat", controls={"type": "modes"}, show_controls=False)
        check("show_controls: false wins over a controls block", count(".strip") == 0)
        make("climate.heat", icon="none", name="none", secondary="none")
        check("icon, name and secondary can each be none", js(f"{sr}.querySelector('.icon').hidden && {sr}.querySelector('.name').hidden && {sr}.querySelector('.state').hidden && {sr}.querySelector('.head').hidden"))
        make("climate.heat", secondary="Cozy")
        check("secondary can be any text", txt(".state") == "Cozy")

        # 13. Media player
        make("media_player.tv")
        check("media shows title, artist and volume", txt(".state") == "Take Five · Dave Brubeck · 38%", txt(".state"))
        check("media has volume buttons", count(".strip button") == 2)
        tap(".strip button[data-key=plus]")
        tap(".strip button[data-key=plus]")
        check("volume shows the new value at once", txt(".state").endswith("48%"), txt(".state"))
        page.wait_for_timeout(700)
        check("volume taps add up into one call", js("window.calls") == [["media_player", "volume_set", {"entity_id": "media_player.tv", "volume_level": 0.48}]], js("window.calls"))
        make("media_player.tv", controls={"type": "volume", "step": 10})
        tap(".strip button[data-key=minus]")
        page.wait_for_timeout(700)
        check("controls.step sets the volume step", js("window.calls")[-1][2]["volume_level"] == 0.28, js("window.calls"))
        make("media_player.tv")
        tap(".tile")
        check("tap plays and pauses by default", js("window.calls") == [["media_player", "media_play_pause", {"entity_id": "media_player.tv"}]], js("window.calls"))
        make("media_player.tv", toggle_target="power")
        tap(".tile")
        check("toggle_target: power toggles power", js("window.calls") == [["media_player", "toggle", {"entity_id": "media_player.tv"}]], js("window.calls"))
        make("media_player.tv", control_type="slider")
        check("volume slider: no strip, fill is the volume", count(".strip") == 0 and js(f"{sr}.querySelector('.tile').className") == "tile slider" and js(f"{sr}.querySelector('.fill').style.width") == "38%")
        js(f"{sr}.querySelector('.tile').dispatchEvent(new KeyboardEvent('keydown', {{key: 'ArrowRight'}}))")
        check("volume slider keys set the volume", js("window.calls")[-1][1] == "volume_set" and js("window.calls")[-1][2]["volume_level"] == 0.43, js("window.calls"))
        make("media_player.tv", control_type="slider", show_controls=False)
        check("slider with show_controls: false is a plain tile", count(".strip") == 0 and js(f"{sr}.querySelector('.tile').className") == "tile toggle")
        make("media_player.tv", controls="none")
        check("media controls can be hidden", count(".strip") == 0)
        make("media_player.off")
        check("a player that is off shows Off and its volume buttons do nothing", txt(".state") == "Off" and js(f"{sr}.querySelector('.strip button').classList.contains('disabled')"))

        # 14. Scene selector
        make("input_select.scene")
        check("scene shows the current option and a chevron", txt(".state") == "Movie night" and count(".chev") == 1)
        tap(".tile")
        check("tap opens the list", count(".list") == 1 and count(".list button") == 4)
        check("the list is in the top layer", js(f"{sr}.querySelector('.list').matches(':popover-open')"))
        check("the current option is marked", js(f"{sr}.querySelector('.list .sel').dataset.option") == "Movie night")
        check("below the tile when there is room", js(f"{sr}.querySelector('.list').dataset.direction") == "down")
        tap(".tile")
        check("tap on the tile while open closes the list", count(".list") == 0)
        tap(".tile")
        page.mouse.click(650, 30)
        page.wait_for_timeout(100)
        check("a press outside closes the list", count(".list") == 0)
        tap(".tile")
        page.keyboard.press("Escape")
        page.wait_for_timeout(100)
        check("Escape closes the list", count(".list") == 0)
        tap(".tile")
        tap(".list button[data-option=Relax]")
        check("picking an option selects it", js("window.calls") == [["input_select", "select_option", {"entity_id": "input_select.scene", "option": "Relax"}]], js("window.calls"))
        check("the list closes and the choice shows at once", count(".list") == 0 and txt(".state") == "Relax")
        js("document.getElementById('host').style.marginTop = '330px'")
        make("input_select.scene")
        tap(".tile")
        up = js(f"(() => {{ const l = {sr}.querySelector('.list').getBoundingClientRect(); const t = {sr}.querySelector('ha-card').getBoundingClientRect(); return [{sr}.querySelector('.list').dataset.direction, l.bottom <= t.top, l.top >= 0]; }})()")
        check("a tile near the bottom edge opens the list upward, on screen", up == ["up", True, True], up)
        js("document.getElementById('host').style.marginTop = ''")
        js("window.states['input_select.scene'].attributes.options = Array.from({length: 30}, (_, i) => 'Scene ' + i)")
        js("document.getElementById('host').style.marginTop = '330px'")
        make("input_select.scene")
        tap(".tile")
        tall = js(f"(() => {{ const l = {sr}.querySelector('.list'); const r = l.getBoundingClientRect(); return [r.top >= 0 && r.bottom <= innerHeight, l.scrollHeight > l.clientHeight]; }})()")
        check("a long list stays on screen and scrolls", tall == [True, True], tall)
        js("document.getElementById('host').style.marginTop = ''")
        js("window.states['input_select.scene'].attributes.options = ['Bright', 'Movie night', 'Relax', 'Off']")

        # 15. Validation of the new options
        for bad in [
            {"entity": "climate.x", "controls": {"type": "volume"}},
            {"entity": "light.a", "controls": {"type": "setpoint"}},
            {"entity": "climate.x", "controls": {"type": "switches"}},
            {"entity": "climate.x", "controls": {"type": "setpoint", "step": 0}},
            {"entity": "media_player.x", "toggle_target": "mute"},
            {"entity": "climate.x", "secondary": 5},
        ]:
            err = js("(c) => { try { document.createElement('entity-control-card').setConfig(c); return ''; } catch (e) { return e.message; } }", {"type": "custom:entity-control-card", **bad})
            check("rejects " + str(bad), err != "", err)
        err = js("(c) => { try { document.createElement('entity-control-card').setConfig(c); return ''; } catch (e) { return e.message; } }", {"entity": "light.a", "controls": "none"})
        check("controls: none is fine on any entity", err == "", err)

        # 16. Editor for the new tiles
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', entity: 'climate.heat'}); e._hass = window.makeHass(); document.body.appendChild(e); window.__ed3 = e; window.__out3 = null; e.addEventListener('config-changed', ev => window.__out3 = ev.detail.config); }""")
        top3 = js("window.__ed3._form.schema.map(g => g.title || g.name)")
        check("climate editor: control type only auto or none, has Controls", "control_type" in top3 and "Controls" in top3 and "secondary" in top3, top3)
        opts = js("window.__ed3._form.schema.find(g => g.name === 'control_type').selector.select.options.map(o => o.value)")
        check("climate control type offers auto and none", opts == ["auto", "none"], opts)
        sub = js("window.__ed3._form.schema.find(g => g.name === 'controls').schema.map(s => s.name)")
        check("controls form offers the step for the setpoint", sub == ["type", "step"], sub)
        js("window.__ed3._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed3._form.data, controls: {type: 'modes', step: 2, modes: ['heat', 'cool']}}}}))")
        check("choosing modes keeps only the modes", js("window.__out3")["controls"] == {"type": "modes", "modes": ["heat", "cool"]}, js("window.__out3"))
        sub = js("window.__ed3._form.schema.find(g => g.name === 'controls').schema.map(s => s.name)")
        check("the form then offers the modes", sub == ["type", "modes"], sub)
        js("window.__ed3._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed3._form.data, controls: {type: 'setpoint'}}}}))")
        check("the default control kind is not stored", "controls" not in js("window.__out3"), js("window.__out3"))
        js("window.__ed3._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed3._form.data, controls: {type: 'none'}}}}))")
        check("controls none is stored", js("window.__out3")["controls"] == {"type": "none"}, js("window.__out3"))
        js("window.__ed3._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed3._form.data, tap_action: {action: 'more-info'}}}}))")
        check("climate's default tap is not stored", "tap_action" not in js("window.__out3"), js("window.__out3"))
        js("window.__ed3._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed3._form.data, entity: 'light.dim'}}}))")
        check("changing to a light drops the controls block", "controls" not in js("window.__out3"), js("window.__out3"))
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', entity: 'media_player.tv'}); e._hass = window.makeHass(); window.__ed4 = e; }""")
        top4 = js("window.__ed4._form.schema.map(g => g.title || g.name)")
        feat = js("window.__ed4._form.schema.find(g => g.title === 'Features').schema.map(s => s.name)")
        check("media editor: control type, Controls, tap toggles", "control_type" in top4 and "Controls" in top4 and "toggle_target" in feat, [top4, feat])
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', entity: 'input_select.scene'}); window.__ed5 = e; }""")
        top5 = js("window.__ed5._form.schema.map(g => g.title || g.name)")
        check("scene editor: no Controls group", "Controls" not in top5, top5)

        # 17. control_type: none (actions only, entity optional)
        def setup_err(c):
            return js("(c) => { try { document.createElement('entity-control-card').setConfig(c); return ''; } catch (e) { return e.message; } }", {"type": "custom:entity-control-card", **c})

        check("no entity is rejected without control_type none", setup_err({"name": "x"}) != "")
        check("control_type none works without an entity", setup_err({"control_type": "none", "name": "x"}) == "")
        js("""() => window.makeCard({type: 'custom:entity-control-card', control_type: 'none', name: 'Water', icon: 'mdi:water', secondary: 'Tap to open', tap_action: {action: 'navigate', navigation_path: '/x'}})""")
        r = js(f"""(() => {{ const q = (s) => {sr}.querySelector(s);
            return {{ name: q('.name').textContent, state: q('.state').textContent, hiddenState: q('.state').hidden, icon: q('.icon ha-icon') && q('.icon ha-icon').getAttribute('icon'), kind: q('.tile').className, strip: !!q('.strip'), on: q('ha-card').classList.contains('on'), missing: !!q('.missing') }}; }})()""")
        check("no entity: name, icon and second line come from the config", r["name"] == "Water" and r["state"] == "Tap to open" and r["icon"] == "mdi:water" and not r["missing"], r)
        check("no entity: a plain tile with no strip, always inactive", "toggle" in r["kind"] and not r["strip"] and not r["on"], r)
        tap(".tile")
        acts = js("window.actions")
        check("no entity: tap runs the configured action", len(acts) == 1 and acts[0]["action"] == "tap" and acts[0]["config"]["tap_action"]["action"] == "navigate", acts)
        js("""() => window.makeCard({type: 'custom:entity-control-card', control_type: 'none', name: 'Plain'})""")
        r = js(f"{sr}.querySelector('.state').textContent + '|' + {sr}.querySelector('.icon ha-icon').getAttribute('icon')")
        check("no entity: no second line and a default icon", r.startswith("|mdi:"), r)
        tap(".tile")
        check("no entity: tap does nothing by default", js("window.actions.length") == 0 and js("window.calls.length") == 0, js("[window.actions, window.calls]"))
        js("""() => window.makeCard({type: 'custom:entity-control-card', control_type: 'none', name: 'T', tap_action: {action: 'toggle'}})""")
        tap(".tile")
        check("no entity: a toggle action is ignored", js("window.actions.length") == 0 and js("window.calls.length") == 0, js("[window.actions, window.calls]"))
        # with an entity: still shows its state, but never controls it
        make("light.dim", control_type="none")
        k = js(f"{sr}.querySelector('.tile').className")
        check("control_type none on a dimmable light is a plain tile", "toggle" in k and "slider" not in k, k)
        tap(".tile")
        check("control_type none with an entity: tap does nothing by default", js("window.actions.length") == 0 and js("window.calls.length") == 0, js("[window.actions, window.calls]"))
        make("climate.heat", control_type="none")
        check("control_type none on a thermostat: no setpoint strip", js(f"!{sr}.querySelector('.strip') || {sr}.querySelector('.strip').hidden"))
        make("light.dim", control_type="none", tap_action={"action": "more-info"})
        tap(".tile")
        check("control_type none with an entity: a configured tap runs", js("window.actions.length") == 1, js("window.actions"))
        # editor
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', control_type: 'none', name: 'Water'}); e._hass = window.makeHass(); document.body.appendChild(e); window.__ed6 = e; window.__out6 = null; e.addEventListener('config-changed', ev => window.__out6 = ev.detail.config); }""")
        sch = js("window.__ed6._form.schema.filter(g => g.name).map(g => [g.name, !!g.required])")
        check("editor without an entity: the entity is optional", ["entity", False] in sch and ["control_type", False] in sch, sch)
        check("editor without an entity: the tap action shows none", js("window.__ed6._form.data.tap_action.action") == "none", js("window.__ed6._form.data.tap_action"))
        js("window.__ed6._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed6._form.data, icon: 'mdi:water'}}}))")
        out = js("window.__out6")
        check("editor saves control_type none and drops the default tap", out.get("control_type") == "none" and "tap_action" not in out and out.get("icon") == "mdi:water", out)

        # 18. state_entity
        def probe():
            return js(f"""(() => {{ const q = (s) => {sr}.querySelector(s); const c = q('ha-card');
                return {{ name: q('.name').textContent, state: q('.state').textContent, on: c.classList.contains('on'), unavailable: c.classList.contains('unavailable'),
                  fill: c.style.getPropertyValue('--fill-color'), kind: q('.tile').className, icon: q('.icon > *') && q('.icon > *').getAttribute('data-kind'), fillOff: q('.fill') && q('.fill').classList.contains('off') }}; }})()""")

        make("switch.one", state_entity={"entity": "light.dim"})
        r = probe()
        check("state_entity: the tile looks on because the light is on, not the off switch", r["on"] and r["state"] == "On" and r["name"] == "Switch", r)
        check("state_entity: the icon is the plain icon of the main entity", r["icon"] == "plain", r)
        tap(".tile")
        check("state_entity: a tap still toggles the main entity", js("window.calls")[0][2]["entity_id"] == "switch.one", js("window.calls"))
        make("switch.rain", state_entity="light.plain")
        r = probe()
        check("state_entity as a plain id: the tile follows it (off) though the switch is on", not r["on"] and r["state"] == "Off", r)
        make("switch.one", state_entity={"entity": "light.dim", "attribute": "brightness"})
        r = probe()
        check("state_entity with an attribute: on, and the second line shows the value", r["on"] and r["state"] == "128", r)
        make("switch.rain", state_entity={"entity": "light.plain", "attribute": "brightness"})
        r = probe()
        check("state_entity with a missing attribute: off, shown as a dash", not r["on"] and r["state"] == "–", r)
        make("switch.one", state_entity="light.color")
        check("state_entity: the color of a colored light is used", "255,0,0" in probe()["fill"].replace(" ", ""), probe()["fill"])
        make("switch.one", state_entity="light.gone")
        check("state_entity: an unavailable state entity dims the tile", probe()["unavailable"])
        make("light.gone", state_entity="light.dim")
        check("state_entity: an unavailable main entity alone does not dim it", not probe()["unavailable"] and probe()["on"], probe())
        make("switch.one", state_entity="light.nope")
        r = probe()
        check("state_entity: a missing entity shows as not found", r["state"] == "Entity not found" and not r["on"], r)
        make("switch.one", state_entity="light.dim", secondary="Mine")
        check("state_entity: a secondary text still wins", probe()["state"] == "Mine")
        make("switch.one", state_entity="light.dim", disable_state_style=True)
        check("state_entity: disable_state_style still keeps the tile inactive", not probe()["on"])
        make("light.dim", state_entity="light.plain")
        r = probe()
        check("state_entity on a slider: the slider stays, the look follows the state entity", "slider" in r["kind"] and r["fillOff"], r)
        make("climate.heat", state_entity="light.dim")
        check("state_entity is ignored on a thermostat", "Heating" in probe()["state"], probe())
        js("""() => window.makeCard({type: 'custom:entity-control-card', control_type: 'none', name: 'Scene', icon: 'mdi:palette', state_entity: 'switch.rain'})""")
        r = probe()
        check("state_entity with no main entity: name and icon from the config, state from the entity", r["name"] == "Scene" and r["on"] and r["state"] == "On", r)
        js("""async () => { window.states['switch.rain'] = {state: 'off', attributes: {friendly_name: 'Rain head'}}; document.querySelector('entity-control-card').hass = makeHass(); }""")
        check("state_entity: the tile updates when the state entity changes", not probe()["on"] and probe()["state"] == "Off", probe())
        js("""() => { window.states['switch.rain'] = {state: 'on', attributes: {friendly_name: 'Rain head'}}; }""")
        for bad in [{"state_entity": 5}, {"state_entity": {}}, {"state_entity": {"attribute": "x"}}]:
            err = js("(c) => { try { document.createElement('entity-control-card').setConfig(c); return ''; } catch (e) { return e.message; } }", {"type": "custom:entity-control-card", "entity": "switch.one", **bad})
            check("rejects " + str(bad), err != "", err)
        js("""() => { const e = document.createElement('entity-control-card-editor'); e.setConfig({type: 'custom:entity-control-card', entity: 'switch.one'}); e._hass = window.makeHass(); document.body.appendChild(e); window.__ed7 = e; window.__out7 = null; e.addEventListener('config-changed', ev => window.__out7 = ev.detail.config); }""")
        feat = js("JSON.parse(JSON.stringify(window.__ed7._form.schema.find(g => g.title === 'Features').schema.find(s => s.name === 'state_entity')))")
        check("editor: Features has a State entity group with an entity and an attribute", feat and [x["name"] for x in feat["schema"]] == ["entity", "attribute"] and feat["schema"][1]["context"] == {"filter_entity": "entity"}, feat)
        check("editor: state_entity has no default", "state_entity" not in js("window.__out7 || {}"))
        js("window.__ed7._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed7._form.data, state_entity: {entity: 'light.dim', attribute: 'brightness'}}}}))")
        check("editor saves the state entity and attribute", js("window.__out7").get("state_entity") == {"entity": "light.dim", "attribute": "brightness"}, js("window.__out7"))
        js("window.__ed7._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed7._form.data, state_entity: {entity: 'light.dim'}}}}))")
        check("editor saves the entity alone without an attribute", js("window.__out7").get("state_entity") == {"entity": "light.dim"}, js("window.__out7"))
        js("window.__ed7._form.dispatchEvent(new CustomEvent('value-changed', {detail: {value: {...window.__ed7._form.data, state_entity: {entity: ''}}}}))")
        check("editor drops an empty state entity", "state_entity" not in js("window.__out7"), js("window.__out7"))

        browser.close()
    server.shutdown()
    print()
    print("FAILED: " + ", ".join(failures) if failures else "All checks passed")
    raise SystemExit(1 if failures else 0)


if __name__ == "__main__":
    run()
