/*
 * Entity Control Card for Home Assistant
 *
 * One tile for lights, fans, switches, covers, thermostats, media players and
 * scene selectors. The behavior follows the entity's domain (override with
 * control_type): a dimmable light is a slider, a fan or switch is a toggle with
 * an animated icon, a cover is a slider with an end strip for full open and full
 * close, a thermostat shows the temperature with a strip (setpoint, modes or
 * switches), a media player has volume buttons or a volume slider, an
 * input_select opens a list. Hold can do nothing, open a popup or the stock
 * more-info dialog.
 *
 * https://github.com/wmandra/lovelace-entity-control-card
 */

const EC_VERSION = "0.1.0";

const EC_DEFAULTS = {
  control_type: "auto",
  show_icon: true,
  show_state: true,
  show_temperature_when_off: true,
  icon_animation: true,
  show_controls: true,
  haptic: true,
  height: "100px",
};

/* The light tick on the phone: Home Assistant's "haptic" event on the window, which the Companion app turns into a
   vibration. `haptic: false` on the card or badge turns it off; without that, `--entity-control-card-haptic: false` in the theme does. */
function ecHaptic(el, config) {
  const cfg = config || {};
  let on = true;
  if (cfg.haptic !== undefined && cfg.haptic !== null) on = !(cfg.haptic === false || cfg.haptic === "false");
  else {
    const v = getComputedStyle(el).getPropertyValue("--entity-control-card-haptic").trim().toLowerCase();
    if (v === "false" || v === "0" || v === "off") on = false;
  }
  if (on) window.dispatchEvent(new CustomEvent("haptic", { detail: "selection", bubbles: true, composed: true }));
}

const EC_NO_ENTITY = Object.freeze({ entity_id: "", state: "off", attributes: Object.freeze({}) });
const EC_OFF = new Set(["off", "closed", "unavailable", "unknown", "idle", "standby"]);
const EC_DRAG_PX = 8;
const EC_SETPOINT_DELAY = 600;
const EC_VOLUME_DELAY = 300;
const EC_PREVIEW_HOLD = 1500;
const EC_CONTROL_TYPES = { climate: ["setpoint", "modes", "switches", "none"], media_player: ["volume", "none"] };
const EC_MODE_ICONS = {
  off: "mdi:power",
  heat: "mdi:fire",
  cool: "mdi:snowflake",
  heat_cool: "mdi:sun-snowflake-variant",
  auto: "mdi:thermostat-auto",
  dry: "mdi:water-percent",
  fan_only: "mdi:fan",
};
const EC_PLAIN_ICON_DOMAINS = ["input_select", "select"];
const EC_UNAVAILABLE = ["off", "unavailable", "unknown"];
const EC_HOLD_MS = 500;
const EC_RIPPLE_MS = 500;

/* ---------- helpers ---------- */

function ecDomain(entityId) {
  return String(entityId || "").split(".")[0];
}

/* Feature bits (Home Assistant): cover SET_POSITION = 4, fan SET_SPEED = 1. */
function ecDimmable(stateObj) {
  const modes = stateObj.attributes && stateObj.attributes.supported_color_modes;
  if (Array.isArray(modes)) return modes.some((m) => m !== "onoff");
  return stateObj.attributes && stateObj.attributes.brightness !== undefined && stateObj.attributes.brightness !== null;
}

function ecHasPosition(stateObj) {
  return ((stateObj.attributes && stateObj.attributes.supported_features) & 4) === 4;
}

function ecHasSpeed(stateObj) {
  return ((stateObj.attributes && stateObj.attributes.supported_features) & 1) === 1;
}

/* media_player features: VOLUME_SET = 4, VOLUME_STEP = 1024. */
function ecHasVolumeSet(stateObj) {
  return ((stateObj.attributes && stateObj.attributes.supported_features) & 4) === 4;
}

function ecHasVolumeStep(stateObj) {
  return ((stateObj.attributes && stateObj.attributes.supported_features) & 1024) === 1024;
}

/* The controls option as {type, ...}: absent means the domain's default, "none" or type none hides them. */
function ecControls(config) {
  const domain = ecDomain(config.entity);
  const dflt = domain === "climate" ? "setpoint" : domain === "media_player" ? "volume" : "none";
  const raw = config.controls;
  if (raw === undefined || raw === null || raw === "") return { type: dflt };
  if (raw === "none") return { type: "none" };
  if (typeof raw === "object" && !Array.isArray(raw)) return { ...raw, type: raw.type || dflt };
  return { type: "invalid" };
}

/* control_type: none is a tile that only runs its actions, so its tap does nothing unless one is set. */
/* state_entity: {entity, attribute?} (or a plain entity id): the entity every state display follows. */
function ecStateSource(config) {
  const raw = config.state_entity;
  if (typeof raw === "string" && raw) return { entity: raw };
  if (raw && typeof raw === "object" && typeof raw.entity === "string" && raw.entity) {
    return { entity: raw.entity, attribute: typeof raw.attribute === "string" && raw.attribute ? raw.attribute : undefined };
  }
  return null;
}

/* players: a media player tile that follows the first player whose rules match.
   players:
     - entity: media_player.appletv
       icon: mdi:apple            # optional; name: also allowed
       when: { state_not: "off" } # one rule or a list that must all match
   Rule keys: entity (default: the player), attribute, state, state_not (a value or a list).
   A player without `when` always matches. The same rules as media-switcher-card. */
function ecRules(when, own, where) {
  if (when === undefined || when === null) return [];
  return (Array.isArray(when) ? when : [when]).map((c, i) => {
    if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error(`'players' ${where} rule ${i + 1} must be an object`);
    const entity = c.entity === undefined ? own : c.entity;
    if (typeof entity !== "string" || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(entity)) throw new Error(`'players' ${where} rule ${i + 1} has an invalid 'entity'`);
    const hasState = c.state !== undefined && c.state !== null;
    const hasNot = c.state_not !== undefined && c.state_not !== null;
    if (!hasState && !hasNot) throw new Error(`'players' ${where} rule ${i + 1} needs 'state' or 'state_not'`);
    if (c.attribute !== undefined && (typeof c.attribute !== "string" || !c.attribute)) throw new Error(`'players' ${where} rule ${i + 1}: 'attribute' must be a name`);
    const arr = (v) => (Array.isArray(v) ? v : [v]).map(String);
    return { entity, attribute: c.attribute, state: hasState ? arr(c.state) : undefined, state_not: hasNot ? arr(c.state_not) : undefined };
  });
}

function ecPlayers(config) {
  if (config.players === undefined) return null;
  if (!Array.isArray(config.players) || !config.players.length) throw new Error("'players' must be a list of media players");
  if (ecDomain(config.entity) !== "media_player") throw new Error("'players' needs a media_player 'entity'");
  return config.players.map((entry, i) => {
    const p = typeof entry === "string" ? { entity: entry } : entry;
    const where = `player ${i + 1}`;
    if (!p || typeof p !== "object" || typeof p.entity !== "string" || !/^media_player\.[a-z0-9_]+$/.test(p.entity)) throw new Error(`'players' ${where} needs an 'entity' that is a media_player`);
    for (const k of ["icon", "name"]) if (p[k] !== undefined && typeof p[k] !== "string") throw new Error(`'players' ${where} '${k}' must be text`);
    return { entity: p.entity, icon: p.icon || undefined, name: p.name || undefined, when: ecRules(p.when, p.entity, where) };
  });
}

function ecRuleMatches(c, states) {
  const st = states && states[c.entity];
  const actual = st ? (c.attribute ? st.attributes[c.attribute] : st.state) : undefined;
  if (c.state && !(actual !== undefined && c.state.includes(String(actual)))) return false;
  if (c.state_not && actual !== undefined && c.state_not.includes(String(actual))) return false;
  return true;
}

const EC_ATTR_OFF = new Set(["off", "closed", "unavailable", "unknown", "idle", "standby", "none", "false", "0", ""]);

/* Templates (name, icon, secondary) work on control_type none tiles and on media players. */
function ecIsTemplate(v) {
  return typeof v === "string" && (v.includes("{{") || v.includes("{%"));
}

const EC_TEMPLATE_FIELDS = ["name", "icon", "secondary", "state_entity"];

function ecTemplatesOn(config) {
  return config.control_type === "none" || ecDomain(config.entity) === "media_player";
}

function ecDefaultTap(domain, controlType) {
  if (controlType === "none") return { action: "none" };
  return domain === "climate" ? { action: "more-info" } : { action: "toggle" };
}

function ecDeg(v) {
  return `${Number(Number(v).toFixed(1))}°`;
}

function ecDeg2(v) {
  return v === undefined || v === null || Number.isNaN(Number(v)) ? "–" : ecDeg(v);
}

function ecCap(text) {
  return String(text).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

function ecSliderSupported(domain, stateObj) {
  if (domain === "light") return ecDimmable(stateObj);
  if (domain === "cover") return ecHasPosition(stateObj);
  if (domain === "fan") return ecHasSpeed(stateObj);
  if (domain === "media_player") return true;
  return false;
}

/* The mode for this entity: what the control does and whether the end strip shows. */
function ecResolve(config, stateObj) {
  const domain = ecDomain(config.entity);
  let kind = "toggle";
  const wanted = config.control_type || "auto";
  /* none: no slider, no strip, no list. Only the tile and its actions. */
  if (wanted === "none") return { domain, kind: "toggle", strip: null, controls: { type: "none" } };
  const controls = ecControls(config);
  if (domain === "climate") kind = "climate";
  else if (domain === "input_select" || domain === "select") kind = "select";
  /* A media player's volume support is not checked here: many players drop their features while off. */
  else if (domain === "media_player") kind = wanted === "slider" && config.show_controls !== false ? "slider" : "toggle";
  else if (wanted === "slider") kind = ecSliderSupported(domain, stateObj) ? "slider" : "toggle";
  else if (wanted === "auto" && (domain === "light" || domain === "cover" || domain === "fan")) {
    kind = ecSliderSupported(domain, stateObj) ? "slider" : "toggle";
  }
  /* show_controls: false always wins over a controls block. */
  let strip = null;
  if (config.show_controls !== false) {
    if (domain === "cover") strip = "cover";
    else if (domain === "climate" && controls.type !== "none") strip = controls.type;
    else if (domain === "media_player" && kind !== "slider" && controls.type === "volume") strip = "volume";
  }
  return { domain, kind, strip, controls };
}

/* A fan moves in steps of percentage_step (for example 25 for four speeds); other sliders by 1. */
function ecStep(domain, stateObj) {
  const step = domain === "fan" ? Number(stateObj.attributes && stateObj.attributes.percentage_step) : 1;
  return step > 0 ? step : 1;
}

function ecSnap(domain, stateObj, pct) {
  const step = ecStep(domain, stateObj);
  if (step <= 1) return Math.max(0, Math.min(100, Math.round(pct)));
  return Math.max(0, Math.min(100, Math.round(Math.round(pct / step) * step)));
}

function ecValue(domain, stateObj) {
  const a = stateObj.attributes || {};
  if (domain === "light") {
    if (stateObj.state !== "on") return 0;
    return a.brightness === undefined || a.brightness === null ? 100 : Math.round((Number(a.brightness) / 255) * 100);
  }
  if (domain === "cover") return a.current_position === undefined || a.current_position === null ? (stateObj.state === "open" ? 100 : 0) : Number(a.current_position);
  if (domain === "fan") return stateObj.state === "on" ? (a.percentage === undefined || a.percentage === null ? 100 : Number(a.percentage)) : 0;
  if (domain === "media_player") return a.volume_level === undefined || a.volume_level === null ? 0 : Math.round(Number(a.volume_level) * 100);
  return stateObj.state === "on" ? 100 : 0;
}

function ecIsOn(domain, stateObj) {
  const s = stateObj.state;
  if (domain === "cover") return s === "open" || s === "opening" || s === "closing";
  if (domain === "media_player") return s === "playing" || s === "buffering" || s === "on";
  return !EC_OFF.has(s);
}

function ecEntityColor(stateObj) {
  const rgb = stateObj.attributes && stateObj.attributes.rgb_color;
  if (Array.isArray(rgb) && rgb.length === 3 && stateObj.state === "on") return `rgb(${rgb.join(",")})`;
  return null;
}

/* Colors come from the theme's state color variables, most specific first (the order
 * Home Assistant documents): state-{domain}-{device_class}-{state}-color,
 * state-{domain}-{state}-color, state-{domain}-(active|inactive)-color,
 * state-(active|inactive)-color. A theme change applies here with no card config. */
function ecStateColor(domain, stateObj, active, fallback) {
  const kind = active ? "active" : "inactive";
  const state = String(stateObj.state).replace(/[^a-zA-Z0-9_-]/g, "_");
  const dc = stateObj.attributes && stateObj.attributes.device_class;
  let chain = `var(--state-${kind}-color, ${fallback})`;
  chain = `var(--state-${domain}-${kind}-color, ${chain})`;
  chain = `var(--state-${domain}-${state}-color, ${chain})`;
  if (dc) chain = `var(--state-${domain}-${dc}-${state}-color, ${chain})`;
  return chain;
}

/* The name shown: a plain string, or the parts of a composable name (area, floor, device,
 * entity, text, in any order) joined with spaces. Falls back to the friendly name. */
function ecName(config, hass, stateObj) {
  const cfg = config.name;
  if (typeof cfg === "string" && cfg !== "") return cfg;
  const id = config.entity;
  const friendly = (stateObj && stateObj.attributes && stateObj.attributes.friendly_name) || id;
  const parts = Array.isArray(cfg) ? cfg : cfg && typeof cfg === "object" ? [cfg] : null;
  if (!parts) return friendly;
  const reg = hass && hass.entities && hass.entities[id];
  const dev = reg && reg.device_id && hass.devices ? hass.devices[reg.device_id] : undefined;
  const areaId = (reg && reg.area_id) || (dev && dev.area_id);
  const area = areaId && hass.areas ? hass.areas[areaId] : undefined;
  const deviceName = dev ? dev.name_by_user || dev.name : undefined;
  const out = [];
  for (const part of parts) {
    let value;
    switch (part && part.type) {
      case "area":
        value = area && area.name;
        break;
      case "floor":
        value = area && area.floor_id && hass.floors && hass.floors[area.floor_id] ? hass.floors[area.floor_id].name : undefined;
        break;
      case "device":
        value = deviceName;
        break;
      case "entity":
        value = (reg && reg.name) || (deviceName && friendly.startsWith(`${deviceName} `) ? friendly.slice(deviceName.length + 1) : friendly);
        break;
      case "text":
        value = part.text;
        break;
      default:
        value = undefined;
    }
    if (value) out.push(value);
  }
  return out.length ? out.join(" ") : friendly;
}

const EC_ICONS = {
  light: "mdi:lightbulb",
  fan: "mdi:fan",
  switch: "mdi:toggle-switch",
  cover: "mdi:window-shutter",
  input_boolean: "mdi:toggle-switch",
  climate: "mdi:thermostat",
  media_player: "mdi:speaker",
  input_select: "mdi:palette",
  select: "mdi:palette",
};

/* ---------- the card ---------- */

/* ---------- popup layout (layout: popup, or popup_mode: true) ----------
 * The body of a more-info style dialog for a light, fan or cover: the state in big text, a tall
 * vertical control, mode buttons and presets. It draws no background of its own, so it sits on a
 * Browser Mod popup (or any dialog). Other domains keep the normal tile. */
const EC_POP_DOMAINS = ["light", "fan", "cover", "camera"];
const EC_POP_SWATCHES = [[240, 146, 47], [245, 194, 143], [252, 224, 208], [255, 255, 255], [123, 164, 247], [197, 145, 245], [242, 155, 234], [240, 114, 87]];
const EC_POP_COVER_PRESETS = [0, 25, 75, 100];
const EC_POP_MAX_STEPS = 8;
const EC_CAM_WAIT_MS = 3000;

/* The first element with this tag name below a node, looking through shadow roots. */
function ecDeepFind(root, tag) {
  const scan = (node) => {
    if (!node) return null;
    if (node.localName === tag) return node;
    if (node.shadowRoot) {
      const r = scan(node.shadowRoot);
      if (r) return r;
    }
    for (const c of node.children || []) {
      const r = scan(c);
      if (r) return r;
    }
    return null;
  };
  return scan(root);
}

function ecPopupMode(config) {
  return !!config && (config.layout === "popup" || config.popup_mode === true) && EC_POP_DOMAINS.includes(ecDomain(config.entity));
}

function ecEsc(text) {
  return String(text === undefined || text === null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function ecFeature(stateObj, bit) {
  return ((stateObj.attributes && stateObj.attributes.supported_features) & bit) === bit;
}

/* What a light can do: brightness, any color (hs, xy, rgb...) and/or color temperature. */
function ecLightCaps(stateObj) {
  const a = stateObj.attributes || {};
  const modes = Array.isArray(a.supported_color_modes) ? a.supported_color_modes : [];
  return {
    dim: ecDimmable(stateObj),
    color: modes.some((m) => ["hs", "xy", "rgb", "rgbw", "rgbww"].includes(m)),
    temp: modes.includes("color_temp"),
    effects: Array.isArray(a.effect_list) && a.effect_list.length > 0,
    minK: Number(a.min_color_temp_kelvin) || 2000,
    maxK: Number(a.max_color_temp_kelvin) || 6500,
  };
}

function ecFanSteps(stateObj) {
  const step = Number(stateObj.attributes && stateObj.attributes.percentage_step);
  if (!(step > 0)) return 0;
  const n = Math.round(100 / step);
  return n >= 1 && n <= EC_POP_MAX_STEPS ? n : 0;
}

const EC_POP_CSS = `
  :host { display: block; font-family: var(--entity-control-card-font-family, inherit); }
  ha-card.pop { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 8px 0 16px; box-sizing: border-box; background: var(--entity-control-card-popup-background, transparent); border: none; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none; color: var(--entity-control-card-text-color, var(--primary-text-color)); user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; }
  .head { align-self: stretch; display: flex; align-items: center; gap: 12px; padding: 4px 8px 0 8px; min-width: 0; }
  .head .close { flex: none; }
  .head .hicon { flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; --mdc-icon-size: 28px; color: var(--ec-pop-icon, currentColor); }
  .head .names { min-width: 0; display: flex; flex-direction: column; }
  .head .area { font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head .title { font-size: 20px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .state { text-align: center; }
  .big { font-size: 48px; line-height: 1.1; font-weight: 400; }
  .since { font-size: 14px; color: var(--secondary-text-color); margin-top: 4px; min-height: 1.2em; }
  .stage { display: flex; justify-content: center; }
  .track { position: relative; width: var(--ec-pop-track-width, 120px); border-radius: var(--entity-control-card-popup-track-radius, 24px); overflow: hidden; background: var(--entity-control-card-popup-track-background, color-mix(in srgb, currentColor 14%, transparent)); touch-action: none; cursor: pointer; }
  .track.dim { opacity: 0.5; }
  .pfill { position: absolute; left: 0; right: 0; background: var(--ec-pop-fill, var(--primary-color)); opacity: 0.55; pointer-events: none; transition: height 0.2s ease; }
  .track.bottom .pfill { bottom: 0; }
  .track.top .pfill { top: 0; }
  .track.dragging .pfill { transition: none; }
  .pfill::after { content: ""; position: absolute; left: 50%; width: 50px; height: 4px; margin-left: -25px; border-radius: 2px; background: #fff; opacity: 0.9; }
  .track.bottom .pfill::after { top: 12px; }
  .track.top .pfill::after { bottom: 12px; }
  .track.temp { background: linear-gradient(to top, #ffa94d, #fff3e0 50%, #b9d8ff); }
  .track.temp .pfill { background: none; opacity: 1; height: 0; }
  .track.temp .mark { position: absolute; left: 0; right: 0; height: 4px; margin-top: -2px; background: #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.35); pointer-events: none; }
  .steps { display: flex; flex-direction: column-reverse; width: var(--ec-pop-track-width, 120px); border-radius: 24px; background: var(--entity-control-card-popup-track-background, color-mix(in srgb, currentColor 14%, transparent)); padding: 3px; box-sizing: border-box; gap: 3px; }
  .step { flex: 1 1 0; display: flex; align-items: center; justify-content: center; flex-direction: column; border-radius: 21px; cursor: pointer; font-size: 16px; font-weight: 500; appearance: none; border: 0; background: none; color: inherit; font-family: inherit; }
  .step.sel { background: var(--ec-pop-fill, var(--primary-color)); color: var(--entity-control-card-popup-selected-text, #fff); }
  .wheel { position: relative; width: 240px; height: 240px; border-radius: 50%; touch-action: none; cursor: crosshair; background: radial-gradient(circle closest-side, #fff, rgba(255,255,255,0)), conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); }
  .wheel .dot { position: absolute; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; border: 3px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.4); pointer-events: none; }
  .bar { display: flex; align-items: center; gap: 4px; padding: 4px; border-radius: 30px; background: var(--entity-control-card-popup-track-background, color-mix(in srgb, currentColor 14%, transparent)); }
  .bar .sep { width: 1px; align-self: stretch; margin: 6px 4px; background: var(--divider-color, rgba(255,255,255,.2)); }
  .btn { appearance: none; border: 0; background: none; color: inherit; font-family: inherit; font-size: 14px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-width: 48px; height: 48px; padding: 0 14px; border-radius: 24px; cursor: pointer; --mdc-icon-size: 22px; }
  .btn.round { padding: 0; width: 48px; }
  .btn.sel { background: var(--entity-control-card-popup-selected-background, var(--ec-pop-fill, var(--primary-color))); color: var(--entity-control-card-popup-selected-text-color, #fff); }
  .btn.pill { background: var(--entity-control-card-popup-track-background, color-mix(in srgb, currentColor 14%, transparent)); }
  .stage.camstage { align-self: stretch; padding: 0 12px; }
  .cam { width: 100%; min-height: 120px; display: flex; align-items: center; justify-content: center; border-radius: var(--entity-control-card-popup-camera-radius, 12px); overflow: hidden; background: #000; }
  .cam ha-camera-stream, .cam > * { display: block; width: 100%; }
  .cam.fixed { min-height: 0; }
  .cam.fixed > * { height: 100%; }
  .cam .note { padding: 24px; color: #fff; font-size: 13px; text-align: center; }
  .btn:focus-visible, .step:focus-visible { outline: 2px solid var(--primary-color); }
  .btn, .step, .swatch { transition: background-color 0.15s ease, transform 0.1s ease, filter 0.15s ease; }
  @media (hover: hover) {
    .btn:hover { background: var(--entity-control-card-popup-hover-background, color-mix(in srgb, currentColor 16%, transparent)); }
    .btn.sel:hover { background: var(--entity-control-card-popup-selected-background, var(--ec-pop-fill, var(--primary-color))); filter: brightness(1.12); }
    .step:hover:not(.sel) { background: var(--entity-control-card-popup-hover-background, color-mix(in srgb, currentColor 12%, transparent)); }
    .swatch:hover { filter: brightness(1.12); transform: scale(1.06); }
  }
  .btn:active { background: var(--entity-control-card-popup-pressed-background, color-mix(in srgb, currentColor 28%, transparent)); transform: scale(0.94); }
  .btn.sel:active { background: var(--entity-control-card-popup-selected-background, var(--ec-pop-fill, var(--primary-color))); filter: brightness(0.9); }
  .step:active:not(.sel) { background: color-mix(in srgb, currentColor 22%, transparent); }
  .swatch:active { transform: scale(0.92); }
  .gradient { width: 28px; height: 28px; border-radius: 50%; }
  .gradient.hue { background: conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); }
  .gradient.kelvin { background: linear-gradient(135deg, #ffa94d, #fff3e0, #b9d8ff); }
  .swatches { display: grid; grid-template-columns: repeat(4, 56px); gap: 12px 12px; justify-content: center; }
  .swatch { width: 56px; height: 56px; border-radius: 50%; border: 0; cursor: pointer; padding: 0; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
  select.sel { appearance: none; -webkit-appearance: none; border: 0; background: var(--entity-control-card-popup-track-background, color-mix(in srgb, currentColor 14%, transparent)); color: inherit; font-family: inherit; font-size: 14px; height: 48px; padding: 0 20px; border-radius: 24px; cursor: pointer; max-width: 260px; }
  [hidden] { display: none !important; }
`;

const EC_POP_ICONS = { osc: "mdi:rotate-3d-variant", fwd: "mdi:rotate-right", rev: "mdi:rotate-left", power: "mdi:power", bright: "mdi:brightness-6", pos: "mdi:format-line-spacing", tilt: "mdi:swap-vertical", open: "mdi:arrow-up", close: "mdi:arrow-down", stop: "mdi:stop" };

const EC_POPUP_METHODS = {
  _popInit() {
    this._popMode = this._popMode || null;
    this._popDrag = null;
    this._popPreview = null;
    this._popPrevTimer = null;
    this._popSig = null;
  },

  _buildPopup() {
    const cfg = this._config;
    const stateObj = this._mainObj();
    if (!stateObj) {
      this.shadowRoot.innerHTML = `<style>.missing{padding:12px;color:var(--error-color,#db4437);font-size:13px}</style><div class="missing">Entity not found: ${ecEsc(cfg.entity)}</div>`;
      this._built = false;
      return;
    }
    this._built = true;
    this._popInit();
    this._mode = { domain: ecDomain(cfg.entity), kind: "popup", strip: null, controls: { type: "none" } };
    this._popRender(stateObj);
  },

  /* The parts that decide the markup: when they change the body is drawn again. */
  _popSigOf(stateObj) {
    const d = ecDomain(this._config.entity);
    const a = stateObj.attributes || {};
    if (d === "camera") return "camera";
    if (d === "light") {
      const c = ecLightCaps(stateObj);
      return `light|${c.dim}|${c.color}|${c.temp}|${c.effects}|${a.effect_list ? a.effect_list.join(",") : ""}|${this._popModeNow(stateObj)}`;
    }
    if (d === "fan") return `fan|${ecHasSpeed(stateObj)}|${ecFanSteps(stateObj)}|${ecFeature(stateObj, 2)}|${ecFeature(stateObj, 4)}|${ecFeature(stateObj, 8)}|${a.preset_modes ? a.preset_modes.join(",") : ""}`;
    return `cover|${ecHasPosition(stateObj)}|${ecFeature(stateObj, 128)}|${ecFeature(stateObj, 1)}|${ecFeature(stateObj, 2)}|${ecFeature(stateObj, 8)}|${this._popModeNow(stateObj)}|${this._config.invert_position === true}`;
  },

  /* The control shown in the middle: brightness, color or temp for a light; position or tilt for a cover. */
  _popModeNow(stateObj) {
    const d = ecDomain(this._config.entity);
    if (d === "light") {
      const c = ecLightCaps(stateObj);
      const ok = { brightness: c.dim, color: c.color, temp: c.temp };
      return ok[this._popMode] ? this._popMode : c.dim ? "brightness" : c.color ? "color" : c.temp ? "temp" : "none";
    }
    if (d === "cover") return this._popMode === "tilt" && ecFeature(stateObj, 128) ? "tilt" : "pos";
    return "fan";
  },

  _popRender(stateObj) {
    const cfg = this._config;
    const d = ecDomain(cfg.entity);
    const height = cfg.height === undefined || cfg.height === "" ? "300px" : /^\d+(\.\d+)?$/.test(String(cfg.height)) ? `${cfg.height}px` : cfg.height;
    const mode = this._popModeNow(stateObj);
    this._popSig = this._popSigOf(stateObj);
    const tw = cfg.width === undefined || cfg.width === "" ? "" : /^\d+(\.\d+)?$/.test(String(cfg.width)) ? `${cfg.width}px` : cfg.width;
    let stage = "";
    let bar = "";
    let extra = "";
    const btn = (act, val, icon, cls, title) => `<button class="btn ${cls || "round"}" data-act="${act}" data-val="${ecEsc(val)}" title="${ecEsc(title || "")}"><ha-icon icon="${icon}"></ha-icon></button>`;
    if (d === "camera") {
      /* height: a fixed height. max_height / aspect_ratio: a box with the picture's shape (16/9 unless told) that stops growing at max_height. */
      const css = (v) => (v === undefined || v === null || v === "" ? "" : /^\d+(\.\d+)?$/.test(String(v)) ? `${v}px` : String(v));
      const fixedH = cfg.height === undefined || cfg.height === "" ? "" : height;
      const maxH = css(cfg.max_height);
      const ratio = cfg.aspect_ratio === undefined || cfg.aspect_ratio === "" ? (maxH ? "16 / 9" : "") : String(cfg.aspect_ratio).replace(/\//g, " / ");
      const style = fixedH ? `height:${fixedH}` : [ratio ? `aspect-ratio:${ratio}` : "", maxH ? `max-height:${maxH}` : ""].filter(Boolean).join(";");
      stage = `<div class="cam${fixedH || ratio || maxH ? " fixed" : ""}"${style ? ` style="${ecEsc(style)}"` : ""}></div>`;
    }
    else if (d === "light") {
      const c = ecLightCaps(stateObj);
      if (mode === "none") stage = "";
      else if (mode === "brightness") stage = `<div class="track bottom" data-kind="brightness" style="height:${height}"><div class="pfill"></div></div>`;
      else if (mode === "color") stage = `<div class="wheel" data-kind="wheel"><div class="dot"></div></div>`;
      else stage = `<div class="track temp" data-kind="temp" style="height:${height}"><div class="mark"></div></div>`;
      const modes = [];
      if (c.dim) modes.push(btn("mode", "brightness", EC_POP_ICONS.bright, "round", "Brightness"));
      if (c.color) modes.push(`<button class="btn round" data-act="mode" data-val="color" title="Color"><span class="gradient hue"></span></button>`);
      if (c.temp) modes.push(`<button class="btn round" data-act="mode" data-val="temp" title="Color temperature"><span class="gradient kelvin"></span></button>`);
      bar = `<div class="bar">${btn("power", "", EC_POP_ICONS.power, "round", "Turn on or off")}${modes.length > 1 ? `<span class="sep"></span>${modes.join("")}` : ""}</div>`;
      if (c.color && cfg.show_colors !== false) extra += `<div class="swatches">${EC_POP_SWATCHES.map((rgb) => `<button class="swatch" data-act="rgb" data-val="${rgb.join(",")}" style="background:rgb(${rgb.join(",")})" title="Color"></button>`).join("")}</div>`;
      if (c.effects && cfg.show_effects !== false) extra += `<select class="sel" data-act="effect" title="Effect"><option value="">Effect</option>${stateObj.attributes.effect_list.map((e) => `<option value="${ecEsc(e)}">${ecEsc(e)}</option>`).join("")}</select>`;
    } else if (d === "fan") {
      const n = ecFanSteps(stateObj);
      if (n) {
        const steps = [];
        for (let i = 0; i <= n; i++) steps.push(`<button class="step" data-act="fanpct" data-val="${Math.round((i * 100) / n)}">${i === 0 ? "Off" : i}</button>`);
        stage = `<div class="steps" style="height:${height}">${steps.join("")}</div>`;
      } else if (ecHasSpeed(stateObj)) stage = `<div class="track bottom" data-kind="fan" style="height:${height}"><div class="pfill"></div></div>`;
      const a = stateObj.attributes || {};
      const parts = [btn("power", "", EC_POP_ICONS.power, "round", "Turn on or off")];
      if (ecFeature(stateObj, 2)) parts.push(btn("osc", "", EC_POP_ICONS.osc, "round", "Oscillate"));
      if (ecFeature(stateObj, 4)) parts.push(btn("dir", "", a.direction === "reverse" ? EC_POP_ICONS.rev : EC_POP_ICONS.fwd, "round", "Direction"));
      bar = `<div class="bar">${parts.join("")}</div>`;
      if (ecFeature(stateObj, 8) && Array.isArray(a.preset_modes) && a.preset_modes.length) {
        extra = `<select class="sel" data-act="preset" title="Preset"><option value="">Preset</option>${a.preset_modes.map((p) => `<option value="${ecEsc(p)}">${ecEsc(p)}</option>`).join("")}</select>`;
      }
    } else {
      const tiltOk = ecFeature(stateObj, 128);
      if (ecHasPosition(stateObj) || tiltOk) stage = `<div class="track top" data-kind="${mode}" style="height:${height}"><div class="pfill"></div></div>`;
      const parts = [];
      if (ecFeature(stateObj, 1)) parts.push(btn("cover", "open", EC_POP_ICONS.open, "round", "Open"));
      if (ecFeature(stateObj, 8)) parts.push(btn("cover", "stop", EC_POP_ICONS.stop, "round", "Stop"));
      if (ecFeature(stateObj, 2)) parts.push(btn("cover", "close", EC_POP_ICONS.close, "round", "Close"));
      const modes = ecHasPosition(stateObj) && tiltOk ? `<span class="sep"></span>${btn("mode", "pos", EC_POP_ICONS.pos, "round", "Position")}${btn("mode", "tilt", EC_POP_ICONS.tilt, "round", "Tilt")}` : "";
      bar = parts.length || modes ? `<div class="bar">${parts.join("")}${modes}</div>` : "";
      if (ecHasPosition(stateObj)) extra = `<div class="row">${EC_POP_COVER_PRESETS.map((p) => `<button class="btn pill" data-act="preset-pos" data-val="${p}">${p}%</button>`).join("")}</div>`;
    }
    const showHeader = cfg.show_header === true;
    const area = showHeader && cfg.show_area !== false ? ecName({ entity: cfg.entity, name: [{ type: "area" }] }, this._hass, stateObj) : "";
    const hasArea = showHeader && cfg.show_area !== false && area && area !== ((stateObj.attributes && stateObj.attributes.friendly_name) || cfg.entity);
    /* name works as on the tile: text, or a list of parts (area, floor, device, entity, text). Without it, the entity's own name. */
    const named = this._val("name");
    const hasName = (typeof named === "string" && named !== "") || (Array.isArray(named) && named.length) || (named && typeof named === "object" && !Array.isArray(named));
    const title = showHeader ? ecName({ entity: cfg.entity, name: hasName ? named : [{ type: "entity" }] }, this._hass, stateObj) : "";
    this.shadowRoot.innerHTML = `
      <style>${EC_POP_CSS}</style>
      <ha-card class="pop"${tw ? ` style="--ec-pop-track-width:${ecEsc(tw)}"` : ""}>
        ${showHeader ? `<div class="head"><button class="btn round close" data-act="close" title="Close"><ha-icon icon="mdi:close"></ha-icon></button>${cfg.show_icon === false || cfg.icon === "none" ? "" : '<div class="hicon"></div>'}<div class="names">${hasArea ? `<div class="area">${ecEsc(area)}</div>` : ""}<div class="title">${ecEsc(title)}</div></div></div>` : ""}
        ${d === "camera" ? "" : '<div class="state"><div class="big"></div><div class="since"></div></div>'}
        ${stage ? `<div class="stage${d === "camera" ? " camstage" : ""}">${stage}</div>` : ""}
        ${bar}
        ${extra}
      </ha-card>`;
    const hicon = this.shadowRoot.querySelector(".hicon");
    if (hicon) {
      const useState = !cfg.icon && customElements.get("ha-state-icon");
      this._popIcon = document.createElement(useState ? "ha-state-icon" : "ha-icon");
      if (!useState) this._popIcon.setAttribute("icon", cfg.icon || EC_ICONS[d] || "mdi:help-circle");
      hicon.appendChild(this._popIcon);
    } else this._popIcon = null;
    this._popStream = null;
    this._popFallbackCard = null;
    clearTimeout(this._popCamTimer);
    clearInterval(this._popVideoTimer);
    if (d === "camera") {
      try {
        this._popMountCamera(stateObj);
      } catch (err) {
        console.warn("entity-control-card: the camera popup failed", err);
        const host = this.shadowRoot.querySelector(".cam");
        if (host) host.innerHTML = `<div class="note">The camera player failed: ${ecEsc(err && err.message)}</div>`;
      }
      console.info(`entity-control-card ${EC_VERSION}: camera popup for ${cfg.entity}`);
    }
    this._popBind();
    this._popUpdate();
  },

  /* The card may be built before it is attached to the page (the popup card gives it its hass first), so "still in use"
     means still inside this card's own shadow root, not isConnected. */
  _popAlive(node) {
    return this.shadowRoot.contains(node);
  },

  /* Fallback: HA's live camera card, with the browser's own video controls turned on (play, mute, picture in picture,
     full screen) on the video inside it. */
  _popCamFallback(host) {
    this._popStream = null;
    host.innerHTML = '<div class="note">Loading the camera...</div>';
    const h = window.loadCardHelpers ? window.loadCardHelpers() : Promise.reject(new Error("no helpers"));
    h.then((helpers) => helpers.createCardElement({ type: "picture-entity", entity: this._config.entity, camera_view: "live", ...(host.classList.contains("fixed") ? { fit_mode: "contain" } : {}), show_name: false, show_state: false, tap_action: { action: "none" }, hold_action: { action: "none" } }))
      .then((card) => {
        if (!this._popAlive(host)) return;
        card.hass = this._hass;
        host.textContent = "";
        host.appendChild(card);
        this._popFallbackCard = card;
        let tries = 0;
        clearInterval(this._popVideoTimer);
        this._popVideoTimer = setInterval(() => {
          const v = ecDeepFind(card, "video");
          if (v) {
            v.controls = true;
            clearInterval(this._popVideoTimer);
          } else if (++tries > 60) clearInterval(this._popVideoTimer);
        }, 500);
      })
      .catch(() => {
        if (this._popAlive(host)) host.innerHTML = '<div class="note">The camera player is not available here.</div>';
      });
  },

  /* The live picture is HA's own stream element with its controls on (play, mute, picture in picture, full screen),
     the same one the more-info dialog uses. HA loads it lazily, so a camera card is created once to load it. */
  _popMountCamera(stateObj) {
    const host = this.shadowRoot.querySelector(".cam");
    if (!host) return;
    const make = () => {
      if (!this._popAlive(host) || this._popStream) return;
      host.textContent = "";
      const el = document.createElement("ha-camera-stream");
      el.controls = true;
      el.muted = true;
      if (host.classList.contains("fixed")) el.fitMode = "contain";
      el.hass = this._hass;
      el.stateObj = this._mainObj() || stateObj;
      host.appendChild(el);
      this._popStream = el;
      /* HA's player needs its connection from HA's context. When it still shows nothing, use the live camera card instead. */
      this._popCamTimer = setTimeout(() => {
        if (this._popStream === el && this._popAlive(el) && !(el.shadowRoot && el.shadowRoot.children.length)) this._popCamFallback(host);
      }, EC_CAM_WAIT_MS);
    };
    if (customElements.get("ha-camera-stream")) return make();
    host.innerHTML = '<div class="note">Loading the camera...</div>';
    if (window.loadCardHelpers) {
      window.loadCardHelpers().then((h) => h.createCardElement({ type: "picture-entity", entity: this._config.entity, camera_view: "live" })).catch(() => {});
    }
    Promise.race([customElements.whenDefined("ha-camera-stream"), new Promise((r) => setTimeout(r, 8000))]).then(() => {
      if (customElements.get("ha-camera-stream")) make();
      else if (this._popAlive(host)) host.innerHTML = '<div class="note">The camera player is not available here.</div>';
    });
  },

  _popBind() {
    const root = this.shadowRoot;
    root.addEventListener("click", (e) => {
      const el = e.target.closest("[data-act]");
      if (!el || el.tagName === "SELECT") return;
      this._popAct(el.dataset.act, el.dataset.val);
    });
    root.addEventListener("change", (e) => {
      const el = e.target.closest("select[data-act]");
      if (el && el.value) this._popAct(el.dataset.act, el.value);
    });
    const track = root.querySelector(".track[data-kind], .wheel[data-kind]");
    if (track) {
      track.addEventListener("pointerdown", (e) => this._popDown(e, track));
      track.addEventListener("pointermove", (e) => this._popMove(e));
      track.addEventListener("pointerup", (e) => this._popUp(e));
      track.addEventListener("pointercancel", (e) => this._popUp(e, true));
      /* A drag on the bar belongs to the bar. A dialog around the card (Home Assistant's adaptive dialog turns into a
         bottom sheet on a phone and moves with the finger) must not see it, or the sheet moves along with the slider. */
      for (const t of ["touchstart", "touchmove", "touchend", "touchcancel", "pointerdown", "pointermove", "pointerup", "pointercancel"]) {
        track.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
      }
    }
  },

  /* Closes the dialog this card is in: the nearest ancestor (through shadow roots) that can close itself, such as
     Browser Mod's popup, or an ha-dialog. When there is none, asks Browser Mod to close this browser's popup. */
  _popClose() {
    let n = this;
    while (n) {
      if (n !== this && typeof n.closeDialog === "function") {
        n.closeDialog();
        return;
      }
      if (n.localName === "ha-dialog" || n.localName === "ha-wa-dialog") {
        n.open = false;
        n.dispatchEvent(new CustomEvent("closed", { bubbles: true, composed: true }));
        return;
      }
      n = n.parentNode || n.host || null;
    }
    this._hass.callService("browser_mod", "close_popup", { browser_id: "THIS" });
  },

  _popCall(domain, service, data) {
    this._haptic();
    this._hass.callService(domain, service, { entity_id: this._config.entity, ...(data || {}) });
  },

  _popAct(act, val) {
    const stateObj = this._mainObj();
    if (!stateObj) return;
    const d = ecDomain(this._config.entity);
    if (act === "close") {
      this._haptic();
      this._popClose();
    } else if (act === "mode") {
      this._popMode = val;
      this._popRender(stateObj);
    } else if (act === "power") this._popCall(d, "toggle");
    else if (act === "fanpct") (Number(val) === 0 ? this._popCall("fan", "turn_off") : this._popCall("fan", "set_percentage", { percentage: Number(val) }));
    else if (act === "osc") this._popCall("fan", "oscillate", { oscillating: !(stateObj.attributes && stateObj.attributes.oscillating) });
    else if (act === "dir") this._popCall("fan", "set_direction", { direction: stateObj.attributes && stateObj.attributes.direction === "reverse" ? "forward" : "reverse" });
    else if (act === "preset") this._popCall("fan", "set_preset_mode", { preset_mode: val });
    else if (act === "effect") this._popCall("light", "turn_on", { effect: val });
    else if (act === "rgb") this._popCall("light", "turn_on", { rgb_color: String(val).split(",").map(Number) });
    else if (act === "cover") this._popCall("cover", val === "open" ? "open_cover" : val === "close" ? "close_cover" : "stop_cover");
    else if (act === "preset-pos") this._popCall("cover", "set_cover_position", { position: this._config.invert_position === true ? 100 - Number(val) : Number(val) });
  },

  /* ----- dragging a track or the color wheel ----- */
  _popDown(e, el) {
    if (e.button !== undefined && e.button !== 0) return;
    const stateObj = this._mainObj();
    if (!stateObj || stateObj.state === "unavailable") return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch (err) {
      /* a synthetic event has no active pointer */
    }
    this._popDrag = { el, kind: el.dataset.kind, rect: el.getBoundingClientRect(), value: null };
    el.classList.add("dragging");
    clearTimeout(this._popPrevTimer);
    this._popMove(e);
  },

  _popValueAt(drag, e) {
    const r = drag.rect;
    if (drag.kind === "wheel") {
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const radius = r.width / 2;
      const hue = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      return { h: Math.round(hue), s: Math.round(Math.min(1, Math.hypot(dx, dy) / radius) * 100) };
    }
    const fromTop = drag.el.classList.contains("top");
    const raw = fromTop ? ((e.clientY - r.top) / r.height) * 100 : ((r.bottom - e.clientY) / r.height) * 100;
    let v = Math.max(0, Math.min(100, raw));
    const stateObj = this._mainObj();
    if (drag.kind === "fan" && stateObj) v = ecSnap("fan", stateObj, v);
    return Math.round(v);
  },

  _popMove(e) {
    const drag = this._popDrag;
    if (!drag) return;
    drag.value = this._popValueAt(drag, e);
    this._popPreview = { kind: drag.kind, value: drag.value };
    this._popUpdate();
  },

  _popUp(e, cancelled) {
    const drag = this._popDrag;
    if (!drag) return;
    this._popDrag = null;
    drag.el.classList.remove("dragging");
    try {
      drag.el.releasePointerCapture(e.pointerId);
    } catch (err) {
      /* nothing captured */
    }
    const v = drag.value;
    if (cancelled || v === null || v === undefined) {
      this._popPreview = null;
      this._popUpdate();
      return;
    }
    const stateObj = this._mainObj();
    const caps = stateObj && ecDomain(this._config.entity) === "light" ? ecLightCaps(stateObj) : null;
    if (drag.kind === "brightness") (v === 0 ? this._popCall("light", "turn_off") : this._popCall("light", "turn_on", { brightness_pct: v }));
    else if (drag.kind === "wheel") this._popCall("light", "turn_on", { hs_color: [v.h, v.s] });
    else if (drag.kind === "temp" && caps) this._popCall("light", "turn_on", { color_temp_kelvin: Math.round(caps.minK + (v / 100) * (caps.maxK - caps.minK)) });
    else if (drag.kind === "fan") (v === 0 ? this._popCall("fan", "turn_off") : this._popCall("fan", "set_percentage", { percentage: v }));
    else if (drag.kind === "pos") this._popCall("cover", "set_cover_position", { position: this._config.invert_position === true ? 100 - v : v });
    else if (drag.kind === "tilt") this._popCall("cover", "set_cover_tilt_position", { tilt_position: v });
    /* Keep the dragged value on screen until the entity reports back. */
    this._popPrevTimer = setTimeout(() => {
      this._popPreview = null;
      this._popUpdate();
    }, 1500);
  },

  _popUpdate() {
    const stateObj = this._mainObj();
    if (!stateObj || !this._built) return;
    const root = this.shadowRoot;
    if (!this._popDrag && this._popSigOf(stateObj) !== this._popSig) {
      this._popRender(stateObj);
      return;
    }
    const cfg = this._config;
    const d = ecDomain(cfg.entity);
    const a = stateObj.attributes || {};
    if (d === "camera") {
      if (this._popFallbackCard) this._popFallbackCard.hass = this._hass;
      if (this._popStream) {
        this._popStream.hass = this._hass;
        if (this._popStream.stateObj !== stateObj) this._popStream.stateObj = stateObj;
      }
      if (this._popIcon && this._popIcon.localName === "ha-state-icon") {
        this._popIcon.hass = this._hass;
        this._popIcon.stateObj = stateObj;
      }
      return;
    }
    const pre = this._popPreview;
    const on = ecIsOn(d, stateObj);
    const unavailable = stateObj.state === "unavailable";
    const base = this._hass.formatEntityState ? this._hass.formatEntityState(stateObj) : String(stateObj.state).replace(/^./, (c) => c.toUpperCase());
    const mode = this._popModeNow(stateObj);
    /* values */
    const level = (kind) => (pre && pre.kind === kind ? pre.value : kind === "brightness" ? ecValue("light", stateObj) : kind === "fan" ? ecValue("fan", stateObj) : kind === "tilt" ? Number(a.current_tilt_position) || 0 : this._level(stateObj));
    let text = base;
    if (!unavailable) {
      if (d === "light" && on) {
        const caps = ecLightCaps(stateObj);
        if (pre && pre.kind === "brightness") text = pre.value === 0 ? base.replace(/.*/, "Off") : `${pre.value}%`;
        else if (caps.dim) text = `${ecValue("light", stateObj)}%`;
      } else if (d === "fan" && on) {
        const p = pre && pre.kind === "fan" ? pre.value : a.percentage;
        if (p !== undefined && p !== null) text = `${Math.round(p)}%`;
      } else if (d === "cover") {
        const pos = pre && (pre.kind === "pos" || pre.kind === "tilt") ? (cfg.invert_position === true && pre.kind === "pos" ? 100 - pre.value : pre.value) : a.current_position;
        if (pos !== undefined && pos !== null) text = `${base} · ${Math.round(pos)}%`;
      }
    }
    root.querySelector(".big").textContent = text;
    const since = root.querySelector(".since");
    if (customElements.get("ha-relative-time") && stateObj.last_changed) {
      let rel = since.querySelector("ha-relative-time");
      if (!rel) {
        since.textContent = "";
        rel = document.createElement("ha-relative-time");
        since.appendChild(rel);
      }
      rel.hass = this._hass;
      rel.datetime = stateObj.last_changed;
    }
    /* color */
    const color = ecEntityColor(stateObj) || ecStateColor(d, stateObj, on, "var(--primary-color)");
    root.querySelector("ha-card").style.setProperty("--ec-pop-fill", color);
    root.querySelector("ha-card").style.setProperty("--ec-pop-icon", on ? color : "currentColor");
    if (this._popIcon && this._popIcon.localName === "ha-state-icon") {
      this._popIcon.hass = this._hass;
      this._popIcon.stateObj = stateObj;
    }
    /* tracks */
    const track = root.querySelector(".track[data-kind]");
    if (track) {
      track.classList.toggle("dim", unavailable);
      const kind = track.dataset.kind;
      if (kind === "temp") {
        const caps = ecLightCaps(stateObj);
        const k = Number(a.color_temp_kelvin);
        const frac = pre && pre.kind === "temp" ? pre.value / 100 : k ? (k - caps.minK) / (caps.maxK - caps.minK) : 0.5;
        const mark = track.querySelector(".mark");
        mark.style.bottom = `${Math.max(0, Math.min(1, frac)) * 100}%`;
        mark.style.display = k || pre ? "" : "none";
      } else {
        track.querySelector(".pfill").style.height = `${Math.max(0, Math.min(100, level(kind)))}%`;
      }
    }
    const steps = root.querySelectorAll(".step");
    if (steps.length) {
      const cur = on ? Number(a.percentage) || 0 : 0;
      let best = null;
      steps.forEach((s) => {
        const v = Number(s.dataset.val);
        if (best === null || Math.abs(v - cur) < Math.abs(Number(best.dataset.val) - cur)) best = s;
      });
      steps.forEach((s) => s.classList.toggle("sel", s === best));
    }
    /* wheel */
    const wheel = root.querySelector(".wheel");
    if (wheel) {
      const dot = wheel.querySelector(".dot");
      const hs = pre && pre.kind === "wheel" ? [pre.value.h, pre.value.s] : a.hs_color;
      if (Array.isArray(hs)) {
        const r = wheel.clientWidth ? wheel.clientWidth / 2 : 120;
        const ang = (hs[0] * Math.PI) / 180;
        const dist = (hs[1] / 100) * r;
        dot.style.left = `${r + Math.sin(ang) * dist}px`;
        dot.style.top = `${r - Math.cos(ang) * dist}px`;
        dot.style.background = `hsl(${hs[0]} ${hs[1]}% ${100 - hs[1] / 2}%)`;
        dot.hidden = false;
      } else dot.hidden = true;
    }
    /* buttons and selects */
    root.querySelectorAll('[data-act="mode"]').forEach((b) => b.classList.toggle("sel", b.dataset.val === mode));
    const power = root.querySelector('[data-act="power"]');
    if (power) power.classList.toggle("sel", on);
    const osc = root.querySelector('[data-act="osc"]');
    if (osc) osc.classList.toggle("sel", a.oscillating === true);
    const dir = root.querySelector('[data-act="dir"] ha-icon');
    if (dir) dir.setAttribute("icon", a.direction === "reverse" ? EC_POP_ICONS.rev : EC_POP_ICONS.fwd);
    const preset = root.querySelector('select[data-act="preset"]');
    if (preset) preset.value = a.preset_mode || "";
    const effect = root.querySelector('select[data-act="effect"]');
    if (effect) effect.value = a.effect && a.effect !== "None" ? a.effect : "";
    root.querySelectorAll('[data-act="preset-pos"]').forEach((b) => {
      const pos = a.current_position;
      b.classList.toggle("sel", pos !== undefined && pos !== null && Number(pos) === (cfg.invert_position === true ? 100 - Number(b.dataset.val) : Number(b.dataset.val)));
    });
  },
};

class EntityControlCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = null;
    this._hass = null;
    this._g = null;
    this._preview = null;
    this._previewTimer = null;
    this._holdTimer = null;
    this._sp = null;
    this._spTimer = null;
    this._volTimer = null;
    this._list = null;
    this._pendingOption = null;
    this._pendingTimer = null;
    this._stripSig = null;
  }

  connectedCallback() {
    if (this._config && this._hass) this._syncTemplates();
  }

  disconnectedCallback() {
    this._dropTemplates();
    this._closeList();
    for (const t of ["_previewTimer", "_holdTimer", "_spTimer", "_volTimer", "_pendingTimer", "_popPrevTimer", "_popCamTimer"]) clearTimeout(this[t]);
    clearInterval(this._popVideoTimer);
  }

  static getConfigElement() {
    return document.createElement("entity-control-card-editor");
  }

  static getStubConfig(hass) {
    const id = hass && Object.keys(hass.states).find((e) => e.startsWith("light."));
    return { entity: id || "light.example" };
  }

  setConfig(config) {
    if (!config || typeof config !== "object") throw new Error("Define an 'entity'");
    if (!["auto", "toggle", "slider", "none", undefined].includes(config.control_type)) {
      throw new Error("'control_type' must be auto, toggle, slider or none");
    }
    if (config.entity !== undefined && typeof config.entity !== "string") throw new Error("'entity' must be an entity id");
    if (config.state_entity !== undefined && !ecStateSource(config)) throw new Error("'state_entity' needs an entity (state_entity: {entity: ..., attribute: ...})");
    if (!config.entity && config.control_type !== "none") throw new Error("Define an 'entity' (or set control_type: none)");
    const domain = ecDomain(config.entity);
    if (config.controls !== undefined) {
      const allowed = EC_CONTROL_TYPES[domain];
      const c = ecControls(config);
      if (!allowed && c.type !== "none") throw new Error("'controls' is only for climate and media_player entities");
      if (allowed && !allowed.includes(c.type)) throw new Error(`'controls.type' must be ${allowed.join(", ")}`);
      if (c.type === "switches" && !(Array.isArray(c.entities) && c.entities.length)) throw new Error("'controls.entities' needs at least one entity");
      if (c.step !== undefined && !(Number(c.step) > 0)) throw new Error("'controls.step' must be a number above 0");
      if (c.modes !== undefined && !Array.isArray(c.modes)) throw new Error("'controls.modes' must be a list");
    }
    if (config.toggle_target !== undefined && !["playback", "power"].includes(config.toggle_target)) {
      throw new Error("'toggle_target' must be playback or power");
    }
    const players = ecPlayers(config);
    if (config.secondary !== undefined && typeof config.secondary !== "string") throw new Error("'secondary' must be auto, none or text");
    if (config.layout !== undefined && !["tile", "popup"].includes(config.layout)) throw new Error("'layout' must be tile or popup");
    if (config.popup_mode !== undefined && typeof config.popup_mode !== "boolean") throw new Error("'popup_mode' must be true or false");
    for (const k of ["max_height", "aspect_ratio"]) if (config[k] !== undefined && typeof config[k] !== "string" && typeof config[k] !== "number") throw new Error(`'${k}' must be a number or text`);
    for (const k of ["show_colors", "show_effects", "show_area"]) if (config[k] !== undefined && typeof config[k] !== "boolean") throw new Error(`'${k}' must be true or false`);
    if (config.show_header !== undefined && typeof config.show_header !== "boolean") throw new Error("'show_header' must be true or false");
    this._config = { ...config };
    this._popup = ecPopupMode(this._config);
    this._players = players;
    this._built = false;
    if (this._hass) this._syncTemplates();
    if (this._hass) this._build();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    this._syncTemplates();
    if (!this._built) this._build();
    else this._update();
  }

  get hass() {
    return this._hass;
  }

  getCardSize() {
    return 2;
  }

  getGridOptions() {
    return { columns: 3, min_columns: 2, rows: "auto" };
  }

  /* ----- building ----- */

  /* ----- templates ----- */

  /* The first player whose rules match (players: option), or null. */
  _activePlayer() {
    const list = this._players;
    if (!list || !this._hass) return null;
    return list.find((p) => p.when.every((c) => ecRuleMatches(c, this._hass.states))) || null;
  }

  /* The value of name, icon or secondary: the rendered text of a template, or the config value. */
  _val(field) {
    if (field === "icon" || field === "name") {
      const p = this._activePlayer();
      if (p && p[field]) return p[field];
    }
    const v = this._config[field];
    if (!ecIsTemplate(v) || !ecTemplatesOn(this._config)) return v;
    const t = this._tpl && this._tpl[field];
    return t && typeof t.value === "string" ? t.value : "";
  }

  /* The state_entity entity text as configured (an entity id or a template), or null. */
  _srcText() {
    const raw = this._config.state_entity;
    const text = typeof raw === "string" ? raw : raw && typeof raw === "object" ? raw.entity : undefined;
    return typeof text === "string" && text ? text : null;
  }

  /* The state entity with any template rendered; null while a template has no result yet. */
  _stateSource() {
    const player = this._activePlayer();
    if (player) return { entity: player.entity };
    const text = this._srcText();
    if (!text) return null;
    const raw = this._config.state_entity;
    const attribute = raw && typeof raw === "object" && typeof raw.attribute === "string" && raw.attribute ? raw.attribute : undefined;
    if (ecIsTemplate(text)) {
      if (!ecTemplatesOn(this._config)) return null;
      const t = this._tpl && this._tpl.state_entity;
      return t && typeof t.value === "string" && t.value ? { entity: t.value, attribute } : null;
    }
    return { entity: text, attribute };
  }

  /* The entity the tile controls and shows: on a media player, the state entity when it is a media player that exists. */
  _ctlId() {
    const cfg = this._config;
    if (ecDomain(cfg.entity) === "media_player") {
      const src = this._stateSource();
      if (src && ecDomain(src.entity) === "media_player" && this._hass && this._hass.states && this._hass.states[src.entity]) return src.entity;
    }
    return cfg.entity;
  }

  _dropTemplates() {
    for (const t of Object.values(this._tpl || {})) {
      t.dead = true;
      Promise.resolve(t.unsub).then((u) => typeof u === "function" && u()).catch(() => {});
    }
    this._tpl = {};
  }

  _syncTemplates() {
    const cfg = this._config;
    const conn = this._hass && this._hass.connection;
    if (!cfg || !conn || !conn.subscribeMessage || !this.isConnected) return;
    this._tpl = this._tpl || {};
    for (const field of EC_TEMPLATE_FIELDS) {
      const text = field === "state_entity" ? this._srcText() : cfg[field];
      const want = ecIsTemplate(text) && ecTemplatesOn(cfg) ? text : null;
      const cur = this._tpl[field];
      if (cur && cur.template === want) continue;
      if (cur) {
        cur.dead = true;
        Promise.resolve(cur.unsub).then((u) => typeof u === "function" && u()).catch(() => {});
        delete this._tpl[field];
      }
      if (!want) continue;
      const rec = { template: want, value: undefined, dead: false, unsub: null };
      this._tpl[field] = rec;
      rec.unsub = conn.subscribeMessage(
        (msg) => {
          if (rec.dead) return;
          rec.value = msg && msg.result !== undefined && msg.result !== null ? String(msg.result).trim() : "";
          this._update();
        },
        { type: "render_template", template: want, variables: { entity: cfg.entity || "" }, report_errors: false }
      );
      if (rec.unsub && rec.unsub.catch) rec.unsub.catch(() => { rec.value = ""; });
    }
  }

  /* The slider level shown (and edited). A cover with invert_position shows how closed it is. */
  _level(stateObj) {
    const v = ecValue(this._mode.domain, stateObj);
    return this._mode.domain === "cover" && this._config.invert_position === true ? 100 - v : v;
  }

  _stateObj() {
    /* control_type: none without an entity: a stand-in that is always off, so the tile always looks inactive. */
    if (!this._config.entity) return EC_NO_ENTITY;
    return this._hass && this._hass.states && this._hass.states[this._ctlId()];
  }

  _mainObj() {
    return this._hass && this._hass.states && this._hass.states[this._config.entity];
  }

  _build() {
    if (this._popup) return this._buildPopup();
    const stateObj = this._stateObj();
    const cfg = this._config;
    if (!stateObj) {
      this.shadowRoot.innerHTML = `<style>.missing{padding:12px;color:var(--error-color,#db4437);font-size:13px}.hint{padding:12px;color:var(--secondary-text-color);font-size:13px}</style>${cfg.entity === "more_info.entityId" ? '<div class="hint">Shows the entity that opens the popup.</div>' : `<div class="missing">Entity not found: ${cfg.entity}</div>`}`;
      this._built = false;
      return;
    }
    this._built = true;
    this._mode = ecResolve(cfg, stateObj);
    const m = this._mode;
    const height = cfg.height === undefined || cfg.height === "" ? EC_DEFAULTS.height : /^\d+(\.\d+)?$/.test(String(cfg.height)) ? `${cfg.height}px` : cfg.height;
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; font-family: var(--entity-control-card-font-family, inherit); }
        ha-card {
          display: flex; height: ${height}; overflow: hidden; position: relative; box-sizing: border-box;
          background: var(--entity-control-card-background, var(--ha-card-background, var(--card-background-color, #1c1c1c)));
          -webkit-backdrop-filter: var(--entity-control-card-backdrop-filter, var(--ha-card-backdrop-filter, none));
          backdrop-filter: var(--entity-control-card-backdrop-filter, var(--ha-card-backdrop-filter, none));
          border-radius: var(--entity-control-card-radius, var(--ha-card-border-radius, 12px));
          border: var(--entity-control-card-border, var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, transparent)));
          box-shadow: var(--entity-control-card-box-shadow, var(--ha-card-box-shadow, none));
          color: var(--entity-control-card-text-color, var(--primary-text-color));
          transition: background var(--entity-control-card-color-transition, var(--entity-control-card-transition, 200ms)) cubic-bezier(0.2, 0, 0, 1); user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent;
        }
        ha-card.unavailable { opacity: 0.5; }
        .tile { position: relative; flex: 1 1 auto; min-width: 0; display: flex; align-items: center; cursor: pointer; outline: none; touch-action: manipulation; }
        .tile.slider { touch-action: pan-y; }
        .tile:focus-visible { box-shadow: inset 0 0 0 2px var(--primary-color); }
        .fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: var(--fill-color); opacity: var(--entity-control-card-fill-opacity, 0.55); transition: width var(--entity-control-card-fill-transition, var(--entity-control-card-transition, 500ms)) cubic-bezier(0.05, 0.7, 0.1, 1), opacity var(--entity-control-card-fill-transition, var(--entity-control-card-transition, 500ms)) cubic-bezier(0.2, 0, 0, 1); pointer-events: none; }
        .fill.off { opacity: 0; }
        .fill.solid { width: 100%; }
        .tile.tapped .fill:not(.off) { transition-delay: var(--entity-control-card-tap-delay, 0s); }
        .rip { position: absolute; border-radius: 50%; background: var(--entity-control-card-ripple-color, #fff); pointer-events: none; opacity: 0; animation: rip ${EC_RIPPLE_MS}ms cubic-bezier(0.2, 0.7, 0.3, 1) forwards; }
        @keyframes rip { from { transform: scale(0); opacity: 0.35; } to { transform: scale(1); opacity: 0; } }
        .dragging .fill { transition: none; }
        .dragging.stepped .fill { transition: width 0.25s ease; }
        .content { position: relative; display: flex; align-items: center; gap: 12px; padding: 0 16px; min-width: 0; pointer-events: none; }
        .icon { flex: none; --mdc-icon-size: 32px; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; color: var(--icon-color, currentColor); transition: color var(--entity-control-card-color-transition, var(--entity-control-card-transition, 200ms)) cubic-bezier(0.2, 0, 0, 1); }
        .icon.spin ha-state-icon, .icon.spin ha-icon { animation: ec-spin var(--ec-spin, 0.667s) linear infinite; }
        @keyframes ec-spin { to { transform: rotate(360deg); } }
        .text { min-width: 0; display: flex; flex-direction: column; }
        .name { font-weight: 500; font-size: var(--entity-control-card-name-size, 15px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .state { font-size: var(--entity-control-card-state-size, 13px); color: var(--entity-control-card-secondary-text-color, color-mix(in srgb, currentColor 75%, transparent)); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .content.climate { flex-direction: column; align-items: flex-start; justify-content: center; gap: 2px; width: 100%; box-sizing: border-box; }
        .climate .head { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
        .climate .icon { --mdc-icon-size: 20px; width: 20px; height: 20px; }
        .climate .name { font-size: var(--entity-control-card-climate-name-size, 14px); }
        .climate .big { font-size: var(--entity-control-card-temperature-size, 30px); font-weight: 500; line-height: 1.05; }
        .climate .state, .climate .head { max-width: 100%; }
        .tile.select .content { flex: 1; padding-right: 44px; }
        .chev { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); --mdc-icon-size: 22px; opacity: 0.7; pointer-events: none; }
        .strip.cols2 { display: grid; grid-template-columns: 1fr 1fr; grid-auto-rows: 1fr; width: 40%; }
        .strip.cols2 button + button { border-top: 1px solid rgba(255,255,255,0.12); }
        .strip.cols2 button:nth-child(-n+2) { border-top: 0; }
        .strip.cols2 button:nth-child(2n) { border-left: 1px solid rgba(255,255,255,0.12); }
        .strip button.active { background: var(--entity-control-card-strip-active, rgba(255,255,255,0.2)); }
        .strip button.disabled { opacity: 0.35; pointer-events: none; }
        [hidden] { display: none !important; }
        .strip[hidden] { display: none; }
        .list { position: fixed; inset: auto; margin: 0; padding: var(--ha-space-1); box-sizing: border-box; overflow-y: auto; max-height: calc(var(--entity-control-card-menu-visible-rows, 5) * var(--ha-space-10, 40px) + 2 * var(--ha-space-1, 4px) + 2px); border: var(--entity-control-card-menu-border, 1px solid var(--ha-color-border-neutral-quiet)); border-radius: var(--entity-control-card-menu-radius, var(--ha-border-radius-md)); background: var(--entity-control-card-menu-background, var(--card-background-color)); -webkit-backdrop-filter: var(--entity-control-card-menu-backdrop-filter, var(--ha-card-backdrop-filter)); backdrop-filter: var(--entity-control-card-menu-backdrop-filter, var(--ha-card-backdrop-filter)); color: var(--entity-control-card-menu-text-color, var(--ha-color-on-neutral-normal)); box-shadow: var(--entity-control-card-menu-box-shadow, var(--ha-box-shadow-m)); font-family: inherit; }
        .list button { appearance: none; -webkit-appearance: none; display: flex; align-items: center; justify-content: space-between; gap: var(--ha-space-2); width: 100%; min-height: var(--ha-space-10, 40px); box-sizing: border-box; padding: 0 var(--ha-space-3); border: 0; border-radius: var(--ha-border-radius-md); background: none; color: inherit; font: inherit; font-size: var(--ha-dropdown-font-size, var(--ha-font-size-m)); text-align: left; cursor: pointer; }
        .list button:hover, .list button:focus-visible { background: var(--entity-control-card-menu-item-hover-background, var(--ha-color-fill-neutral-quiet-hover)); outline: none; }
        .list button.sel { background: var(--entity-control-card-menu-item-selected-background, var(--ha-color-fill-primary-quiet-resting)); color: var(--entity-control-card-menu-item-selected-text-color, var(--primary-color)); }
        .list ha-icon { --mdc-icon-size: 18px; }
        .strip { flex: none; width: 25%; min-width: 48px; display: flex; flex-direction: column; border-left: 1px solid rgba(255,255,255,0.12); }
        .strip button { flex: 1; appearance: none; -webkit-appearance: none; background: none; border: 0; color: inherit; cursor: pointer; display: flex; align-items: center; justify-content: center; --mdc-icon-size: 24px; padding: 0; }
        .strip button + button { border-top: 1px solid rgba(255,255,255,0.12); }
        .strip button:active { background: rgba(255,255,255,0.12); }
        .tile::after { content: ""; position: absolute; inset: 0; background: var(--entity-control-card-hover-color, currentColor); opacity: 0; pointer-events: none; transition: opacity var(--entity-control-card-color-transition, var(--entity-control-card-transition, 200ms)) cubic-bezier(0.2, 0, 0, 1); }
        @media (hover: hover) {
          .tile:hover::after { opacity: var(--entity-control-card-hover-opacity, 0.08); }
          .strip button:hover { background: color-mix(in srgb, var(--entity-control-card-hover-color, currentColor) calc(var(--entity-control-card-hover-opacity, 0.08) * 100%), transparent); }
          .strip button.active:hover { background: var(--entity-control-card-strip-active, rgba(255,255,255,0.2)); }
        }
        @media (prefers-reduced-motion: reduce) {
          ha-card, .fill, .icon, .tile::after, .strip button { transition: none !important; }
          .icon.spin ha-state-icon, .icon.spin ha-icon { animation: none !important; }
        }
      </style>
      <ha-card>
        <div class="tile ${m.kind}" role="${m.kind === "slider" ? "slider" : "button"}" tabindex="0"${m.kind === "select" ? ' aria-haspopup="listbox"' : ""}>
          ${m.kind === "select" && !ecStateSource(cfg) ? "" : '<div class="fill"></div>'}
          ${
            m.kind === "climate"
              ? '<div class="content climate"><div class="head"><div class="icon"></div><div class="name"></div></div><div class="big"></div><div class="state"></div></div>'
              : '<div class="content"><div class="icon"></div><div class="text"><div class="name"></div><div class="state"></div></div></div>'
          }
          ${m.kind === "select" ? '<ha-icon class="chev" icon="mdi:chevron-down"></ha-icon>' : ""}
        </div>
        ${
          m.strip === "cover"
            ? '<div class="strip"><button type="button" class="up" aria-label="Open"><ha-icon icon="mdi:arrow-up"></ha-icon></button><button type="button" class="down" aria-label="Close"><ha-icon icon="mdi:arrow-down"></ha-icon></button></div>'
            : m.strip
            ? '<div class="strip"></div>'
            : ""
        }
      </ha-card>`;
    const root = this.shadowRoot;
    this._card = root.querySelector("ha-card");
    this._tile = root.querySelector(".tile");
    this._fill = root.querySelector(".fill");
    this._iconEl = root.querySelector(".icon");
    this._nameEl = root.querySelector(".name");
    this._stateEl = root.querySelector(".state");
    this._bigEl = root.querySelector(".big");
    this._strip = root.querySelector(".strip");
    this._bindTile();
    if (m.strip === "cover") {
      root.querySelector(".up").addEventListener("click", () => {
        this._haptic();
        this._call("cover", "open_cover");
      });
      root.querySelector(".down").addEventListener("click", () => {
        this._haptic();
        this._call("cover", "close_cover");
      });
    }
    this._iconHidden = cfg.show_icon === false || this._val("icon") === "none";
    this._nameHidden = cfg.name === "" || this._val("name") === "none";
    this._iconEl.hidden = this._iconHidden;
    this._nameEl.hidden = this._nameHidden;
    this._stateEl.hidden = cfg.show_state === false || cfg.secondary === "none";
    const head = root.querySelector(".head");
    if (head) head.hidden = this._iconHidden && this._nameHidden;
    this._icon = null;
    this._stripSig = null;
    this._buildStrip();
    this._update();
  }

  /* ----- keeping the display current ----- */

  _update() {
    if (this._popup) return this._popUpdate();
    const stateObj = this._stateObj();
    if (!stateObj || !this._built) return;
    const cfg = this._config;
    const m = this._mode;
    /* state_entity: every state display (on or off, colors, second line) follows it; a thermostat tile keeps its own. A select tile gets a fill then. */
    const rewired = this._ctlId() !== cfg.entity;
    const src = m.kind === "climate" || rewired ? null : this._stateSource();
    let disp = stateObj;
    let dDomain = m.domain;
    let isOn;
    let srcText = "";
    if (src) {
      const real = this._hass && this._hass.states && this._hass.states[src.entity];
      dDomain = ecDomain(src.entity);
      if (!real) {
        disp = { entity_id: src.entity, state: "unavailable", attributes: {} };
        isOn = false;
        srcText = "Entity not found";
      } else if (src.attribute) {
        const v = real.attributes ? real.attributes[src.attribute] : undefined;
        isOn = !(v === undefined || v === null || v === false || v === 0 || EC_ATTR_OFF.has(String(v).toLowerCase()));
        disp = { entity_id: real.entity_id, state: real.state === "unavailable" ? "unavailable" : isOn ? "on" : "off", attributes: real.attributes };
        srcText = v === undefined || v === null ? "–" : this._hass.formatEntityAttributeValue ? String(this._hass.formatEntityAttributeValue(real, src.attribute)) : String(v);
      } else {
        disp = real;
        isOn = ecIsOn(dDomain, real);
        srcText = this._hass.formatEntityState ? this._hass.formatEntityState(real) : String(real.state).replace(/^./, (c) => c.toUpperCase());
      }
    } else {
      isOn = ecIsOn(m.domain, stateObj);
    }
    // disable_state_style: the tile always looks inactive (no fill, plain icon), whatever the state.
    const on = isOn && cfg.disable_state_style !== true;
    const unavailable = disp.state === "unavailable";
    this._card.classList.toggle("on", on && m.kind !== "slider");
    if (m.domain === "climate" && m.kind === "climate") {
      // show_temperature_when_off: false hides the big temperature while the thermostat is off.
      const hide = cfg.show_temperature_when_off === false && stateObj.state === "off";
      this._bigEl.hidden = hide;
      this._bigEl.textContent = hide ? "" : unavailable ? "–" : ecDeg2(stateObj.attributes && stateObj.attributes.current_temperature);
    }
    this._card.classList.toggle("unavailable", unavailable);

    const value = this._preview !== null ? this._preview : this._level(stateObj);
    if (m.kind === "slider") {
      this._fill.classList.remove("solid");
      this._fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
      this._fill.classList.toggle("off", value <= 0 || !on);
      this._tile.setAttribute("aria-valuenow", String(Math.round(value)));
    } else if (this._fill) {
      // Every other tile is filled with its color, all the way across, while it is on; it fades in and out.
      this._fill.classList.add("solid");
      this._fill.style.width = "";
      this._fill.classList.toggle("off", !on);
    }
    const own = cfg.color || ecEntityColor(disp);
    /* A thermostat takes the color of what it is doing (heating, cooling), then its mode. */
    let colorState = disp;
    if (dDomain === "climate" && m.kind === "climate") {
      const act = stateObj.attributes && stateObj.attributes.hvac_action;
      colorState = { state: act === "heating" ? "heat" : act === "cooling" ? "cool" : stateObj.state, attributes: stateObj.attributes };
    }
    const color = own || ecStateColor(dDomain, colorState, true, "var(--primary-color)");
    const idleState = cfg.disable_state_style === true ? { state: "off", attributes: disp.attributes } : colorState;
    const iconColor = on ? color : ecStateColor(dDomain, idleState, false, "currentColor");
    this._card.style.setProperty("--fill-color", color);
    this._card.style.setProperty("--icon-color", iconColor);

    this._nameEl.textContent = this._nameHidden ? "" : ecName({ ...cfg, name: this._val("name") }, this._hass, rewired ? this._mainObj() || stateObj : stateObj);
    const sec = this._val("secondary");
    this._stateEl.textContent = typeof sec === "string" && sec !== "auto" && sec !== "none" ? sec : src && m.kind !== "select" ? srcText : cfg.entity ? this._stateText(stateObj, value, isOn) : "";

    /* A winning player with no icon of its own shows its own entity's icon, not the tile's. */
    const winner = this._activePlayer();
    const ownObj = winner && !winner.icon && this._hass && this._hass.states && this._hass.states[winner.entity];
    if (!this._iconHidden) this._renderIcon(ownObj || (rewired ? this._mainObj() || stateObj : stateObj), rewired, Boolean(ownObj));
    this._updateStrip(stateObj);
    const animate = !src && m.domain === "fan" && cfg.icon_animation !== false && stateObj.state === "on" && on;
    this._iconEl.classList.toggle("spin", animate);
    if (animate) {
      const pct = Number(stateObj.attributes && stateObj.attributes.percentage);
      const p = Number.isNaN(pct) || pct <= 0 ? 100 : pct;
      this._iconEl.style.setProperty("--ec-spin", `${(1 / (1.5 * Math.sqrt(p / 100))).toFixed(3)}s`);
    }
  }

  _stateText(stateObj, value, on) {
    const m = this._mode;
    const base = this._hass.formatEntityState ? this._hass.formatEntityState(stateObj) : String(stateObj.state).replace(/^./, (c) => c.toUpperCase());
    if (stateObj.state === "unavailable") return base;
    if (m.kind === "climate") return this._climateText(stateObj, base);
    if (m.domain === "media_player") return this._mediaText(stateObj, base);
    if (m.kind === "select") return this._pendingOption !== null ? this._pendingOption : stateObj.state;
    if (m.domain === "light" && on && m.kind === "slider") return `${Math.round(value)}%`;
    if (m.domain === "fan" && on && stateObj.attributes.percentage != null) return `${Math.round(stateObj.attributes.percentage)}%`;
    if (m.domain === "cover" && m.kind === "slider" && stateObj.attributes.current_position != null) return `${base} · ${Math.round(value)}%`;
    return base;
  }

  _climateText(stateObj, base) {
    const a = stateObj.attributes || {};
    const sp = this._sp;
    let target = null;
    if (sp) target = sp.t != null ? ecDeg(sp.t) : `${ecDeg(sp.low)}–${ecDeg(sp.high)}`;
    else if (a.temperature != null) target = ecDeg(a.temperature);
    else if (a.target_temp_low != null && a.target_temp_high != null) target = `${ecDeg(a.target_temp_low)}–${ecDeg(a.target_temp_high)}`;
    if (stateObj.state === "off") return base;
    const action = a.hvac_action;
    if ((action === "heating" || action === "cooling") && target) return `${ecCap(action)} to ${target}`;
    const label = action && action !== "off" ? ecCap(action) : base;
    return target ? `${label} · ${target}` : label;
  }

  _mediaText(stateObj, base) {
    const a = stateObj.attributes || {};
    if (EC_UNAVAILABLE.includes(stateObj.state)) return base;
    let text = base;
    if ((stateObj.state === "playing" || stateObj.state === "buffering") && a.media_title) text = a.media_artist ? `${a.media_title} · ${a.media_artist}` : a.media_title;
    const vol = this._preview !== null ? this._preview : a.volume_level != null ? Math.round(Number(a.volume_level) * 100) : null;
    return vol !== null ? `${text} · ${vol}%` : text;
  }

  _renderIcon(stateObj, rewired, own) {
    const cfg = { ...this._config, icon: own ? "" : this._val("icon") };
    const key = cfg.icon || (stateObj.attributes && stateObj.attributes.icon) || "";
    const wantState = Boolean(cfg.entity && (own || !((rewired || this._stateSource()) && this._mode.kind !== "climate")) && !cfg.icon && !EC_PLAIN_ICON_DOMAINS.includes(this._mode.domain) && customElements.get("ha-state-icon"));
    if (this._icon && (this._icon.getAttribute("data-kind") === "state") !== wantState) {
      this._icon.remove();
      this._icon = null;
    }
    if (!this._icon) {
      if (wantState) {
        this._icon = document.createElement("ha-state-icon");
        this._icon.setAttribute("data-kind", "state");
      } else {
        this._icon = document.createElement("ha-icon");
        this._icon.setAttribute("data-kind", "plain");
      }
      this._iconEl.appendChild(this._icon);
    }
    if (this._icon.getAttribute("data-kind") === "state") {
      this._icon.hass = this._hass;
      this._icon.stateObj = stateObj;
    } else {
      this._icon.setAttribute("icon", key || EC_ICONS[this._mode.domain] || (cfg.entity ? "mdi:flash" : "mdi:gesture-tap-button"));
    }
  }

  /* ----- the strip: setpoint, modes, switches or volume ----- */

  _modeList(stateObj) {
    const supported = (stateObj && stateObj.attributes && stateObj.attributes.hvac_modes) || [];
    const wanted = this._mode.controls.modes;
    return Array.isArray(wanted) ? wanted.filter((x) => supported.includes(x)) : supported.slice();
  }

  _switchList() {
    const list = this._mode.controls.entities || [];
    return list.map((e) => (typeof e === "string" ? { entity: e } : e)).filter((e) => e && e.entity);
  }

  _buildStrip() {
    const strip = this._strip;
    const m = this._mode;
    if (!strip || m.strip === "cover") return;
    const st = this._stateObj();
    let items = [];
    if (m.strip === "setpoint") {
      items = [
        { key: "plus", icon: "mdi:plus", label: "Warmer", fn: () => this._nudge(1) },
        { key: "minus", icon: "mdi:minus", label: "Cooler", fn: () => this._nudge(-1) },
      ];
    } else if (m.strip === "volume") {
      items = [
        { key: "plus", icon: "mdi:plus", label: "Volume up", fn: () => this._volume(1) },
        { key: "minus", icon: "mdi:minus", label: "Volume down", fn: () => this._volume(-1) },
      ];
    } else if (m.strip === "modes") {
      items = this._modeList(st).map((mode) => ({
        key: `mode-${mode}`,
        mode,
        icon: EC_MODE_ICONS[mode] || "mdi:thermostat",
        label: ecCap(mode),
        fn: () => this._call("climate", "set_hvac_mode", { hvac_mode: mode }),
      }));
    } else if (m.strip === "switches") {
      items = this._switchList().map((e) => {
        const target = this._hass && this._hass.states && this._hass.states[e.entity];
        return {
          key: `switch-${e.entity}`,
          entity: e.entity,
          icon: e.icon,
          label: e.name || (target && target.attributes && target.attributes.friendly_name) || e.entity,
          fn: () => this._hass.callService("homeassistant", "toggle", { entity_id: e.entity }),
        };
      });
    }
    strip.textContent = "";
    strip.classList.toggle("cols2", items.length > 3);
    strip.hidden = items.length === 0;
    for (const it of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.key = it.key;
      b.setAttribute("aria-label", it.label);
      b.title = it.label;
      const useState = it.entity && !it.icon && customElements.get("ha-state-icon");
      const icon = document.createElement(useState ? "ha-state-icon" : "ha-icon");
      if (!useState) icon.setAttribute("icon", it.icon || EC_MODE_ICONS[it.mode] || "mdi:flash");
      b.appendChild(icon);
      b.addEventListener("click", (ev) => {
        this._haptic();
        it.fn(ev);
      });
      strip.appendChild(b);
      it.el = b;
      it.iconEl = icon;
    }
    this._items = items;
    this._stripSig = m.strip === "modes" ? this._modeList(st).join(",") : null;
  }

  _updateStrip(stateObj) {
    const m = this._mode;
    if (!this._strip || !m.strip || m.strip === "cover") return;
    if (m.strip === "modes" && this._modeList(stateObj).join(",") !== this._stripSig) this._buildStrip();
    const a = stateObj.attributes || {};
    const dead = EC_UNAVAILABLE.includes(stateObj.state);
    for (const it of this._items || []) {
      let disabled = false;
      let active = false;
      if (m.strip === "setpoint") disabled = dead || (a.temperature == null && !(a.target_temp_low != null && a.target_temp_high != null) && !this._sp);
      else if (m.strip === "volume") disabled = dead || (a.volume_level == null && !ecHasVolumeStep(stateObj));
      else if (m.strip === "modes") {
        disabled = stateObj.state === "unavailable";
        active = stateObj.state === it.mode;
      } else if (m.strip === "switches") {
        const target = this._hass.states[it.entity];
        disabled = !target || target.state === "unavailable";
        active = Boolean(target) && target.state === "on";
        if (it.iconEl && it.iconEl.tagName === "HA-STATE-ICON" && target) {
          it.iconEl.hass = this._hass;
          it.iconEl.stateObj = target;
        }
        // The icon takes the entity's state color: its own color while on (a light's rgb), then the theme's
        // state color lookup, and the inactive one while off.
        if (it.iconEl) {
          const dom = it.entity.split(".")[0];
          const dead = !target || target.state === "unavailable";
          it.iconEl.style.color = !target
            ? ""
            : active && !dead
              ? ecEntityColor(target) || ecStateColor(dom, target, true, "var(--primary-color)")
              : ecStateColor(dom, target, false, "currentColor");
        }
      }
      it.el.classList.toggle("disabled", disabled);
      it.el.classList.toggle("active", active);
      if (m.strip === "modes" || m.strip === "switches") it.el.setAttribute("aria-pressed", String(active));
    }
  }

  _stepSize(stateObj) {
    const own = Number(this._mode.controls.step);
    if (own > 0) return own;
    const fromEntity = Number(stateObj.attributes && stateObj.attributes.target_temp_step);
    if (fromEntity > 0) return fromEntity;
    const unit = this._hass && this._hass.config && this._hass.config.unit_system && this._hass.config.unit_system.temperature;
    return unit === "°C" ? 0.5 : 1;
  }

  /* Taps on + and - add up; the service is called once the taps stop. */
  _nudge(dir) {
    const st = this._stateObj();
    if (!st || EC_UNAVAILABLE.includes(st.state)) return;
    const a = st.attributes || {};
    const step = this._stepSize(st);
    const num = (v, fallback) => (v === undefined || v === null || Number.isNaN(Number(v)) ? fallback : Number(v));
    const min = num(a.min_temp, -Infinity);
    const max = num(a.max_temp, Infinity);
    const round = (v) => Number(v.toFixed(2));
    const sp = this._sp;
    if ((sp && sp.t != null) || a.temperature != null) {
      const base = sp && sp.t != null ? sp.t : Number(a.temperature);
      this._sp = { t: Math.min(max, Math.max(min, round(base + dir * step))) };
    } else if ((a.target_temp_low != null && a.target_temp_high != null) || (sp && sp.low != null)) {
      /* A heat/cool range moves as a whole. */
      const low = sp && sp.low != null ? sp.low : Number(a.target_temp_low);
      const high = sp && sp.high != null ? sp.high : Number(a.target_temp_high);
      const shift = dir > 0 ? Math.min(dir * step, max - high) : Math.max(dir * step, min - low);
      this._sp = { low: round(low + shift), high: round(high + shift) };
    } else return;
    this._update();
    clearTimeout(this._spTimer);
    this._spTimer = setTimeout(() => this._commitSetpoint(), EC_SETPOINT_DELAY);
  }

  _commitSetpoint() {
    const sp = this._sp;
    if (!sp) return;
    if (sp.t != null) this._call("climate", "set_temperature", { temperature: sp.t });
    else this._call("climate", "set_temperature", { target_temp_low: sp.low, target_temp_high: sp.high });
    clearTimeout(this._spTimer);
    this._spTimer = setTimeout(() => {
      this._sp = null;
      this._update();
    }, EC_PREVIEW_HOLD);
  }

  _volume(dir) {
    const st = this._stateObj();
    if (!st || EC_UNAVAILABLE.includes(st.state)) return;
    const a = st.attributes || {};
    const own = Number(this._mode.controls.step);
    const step = own > 0 ? own : 5;
    if (a.volume_level != null) {
      const base = this._preview !== null ? this._preview : Math.round(Number(a.volume_level) * 100);
      const v = Math.max(0, Math.min(100, base + dir * step));
      clearTimeout(this._previewTimer);
      this._preview = v;
      this._update();
      clearTimeout(this._volTimer);
      this._volTimer = setTimeout(() => this._commit(v), EC_VOLUME_DELAY);
    } else if (ecHasVolumeStep(st)) this._call("media_player", dir > 0 ? "volume_up" : "volume_down");
  }

  /* ----- the scene list (input_select, select) ----- */

  _openList() {
    const st = this._stateObj();
    const options = (st && st.attributes && st.attributes.options) || [];
    if (!options.length) return;
    this._closeList();
    const pop = document.createElement("div");
    pop.className = "list";
    pop.setAttribute("role", "listbox");
    pop.setAttribute("popover", "manual");
    const current = this._pendingOption !== null ? this._pendingOption : st.state;
    for (const opt of options) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "option");
      b.dataset.option = opt;
      const label = document.createElement("span");
      label.textContent = opt;
      b.appendChild(label);
      if (opt === current) {
        b.classList.add("sel");
        b.setAttribute("aria-selected", "true");
        const tick = document.createElement("ha-icon");
        tick.setAttribute("icon", "mdi:check");
        b.appendChild(tick);
      }
      b.addEventListener("click", () => {
        this._haptic();
        this._pick(opt);
      });
      pop.appendChild(b);
    }
    pop.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = [...pop.querySelectorAll("button")];
      const i = all.indexOf(this.shadowRoot.activeElement);
      const next = all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length];
      if (next) next.focus();
    });
    pop.addEventListener("toggle", (e) => {
      if (e.newState === "closed" && this._list === pop) this._closeList();
    });
    /* A manual popover (top layer, so no scroller or card clips it); closing is ours: a press outside or Escape. */
    this._outside = (e) => {
      if (this._list && !e.composedPath().includes(this._list) && !e.composedPath().includes(this._tile)) this._closeList();
    };
    this._escape = (e) => {
      if (e.key === "Escape" && this._list) this._closeList();
    };
    document.addEventListener("pointerdown", this._outside, true);
    document.addEventListener("keydown", this._escape, true);
    this.shadowRoot.appendChild(pop);
    this._list = pop;
    this._placeList(pop, options.length);
    if (pop.showPopover) {
      try {
        pop.showPopover();
      } catch (err) {
        /* stays a fixed-position list */
      }
    }
    const sel = pop.querySelector(".sel") || pop.querySelector("button");
    if (sel) sel.focus({ preventScroll: true });
    this._tile.setAttribute("aria-expanded", "true");
  }

  /* Opens below the tile, or above it when there is more room there (a tile at the bottom edge). */
  _placeList(pop, count) {
    const r = this._card.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const margin = 8;
    const gap = 6;
    const cap = parseFloat(getComputedStyle(pop).maxHeight);
    const want = isFinite(cap) ? Math.min(count * 40 + 12, cap) : count * 40 + 12;
    const below = vh - r.bottom - gap - margin;
    const above = r.top - gap - margin;
    const down = below >= want || below >= above;
    const room = Math.max(96, down ? below : above);
    const width = Math.min(Math.max(r.width, 180), vw - 2 * margin);
    pop.style.width = `${width}px`;
    pop.style.maxHeight = room < want ? `${Math.floor(room)}px` : "";
    pop.style.left = `${Math.max(margin, Math.min(r.left, vw - width - margin))}px`;
    if (down) {
      pop.style.top = `${r.bottom + gap}px`;
      pop.style.bottom = "auto";
    } else {
      pop.style.bottom = `${vh - r.top + gap}px`;
      pop.style.top = "auto";
    }
    pop.dataset.direction = down ? "down" : "up";
  }

  _closeList() {
    if (this._outside) document.removeEventListener("pointerdown", this._outside, true);
    if (this._escape) document.removeEventListener("keydown", this._escape, true);
    this._outside = null;
    this._escape = null;
    const pop = this._list;
    this._list = null;
    if (!pop) return;
    try {
      if (pop.matches && pop.matches(":popover-open")) pop.hidePopover();
    } catch (err) {
      /* already closed */
    }
    pop.remove();
    if (this._tile) this._tile.setAttribute("aria-expanded", "false");
  }

  _pick(option) {
    const d = this._mode.domain;
    this._call(d, "select_option", { option });
    this._pendingOption = option;
    clearTimeout(this._pendingTimer);
    this._pendingTimer = setTimeout(() => {
      this._pendingOption = null;
      this._update();
    }, EC_PREVIEW_HOLD);
    this._closeList();
    this._update();
  }

  /* ----- actions ----- */

  _call(domain, service, data) {
    this._hass.callService(domain, service, { entity_id: this._ctlId(), ...(data || {}) });
  }

  _toggle() {
    const d = this._mode.domain;
    if (d === "cover") this._call("cover", "toggle");
    else if (d === "media_player") this._call("media_player", this._config.toggle_target === "power" ? "toggle" : "media_play_pause");
    else if (this._mode.kind === "select") this._openList();
    else if (d === "lock") {
      /* A lock has no toggle service: locked unlocks, anything else locks. */
      const st = this._stateObj();
      if (!st || st.state === "unavailable" || st.state === "unknown") return;
      this._call("lock", st.state === "locked" ? "unlock" : "lock");
    } else this._call("homeassistant", "toggle");
  }

  _commit(pct) {
    const d = this._mode.domain;
    const v = Math.round(pct);
    if (d === "light") {
      if (v <= 0) this._call("light", "turn_off");
      else this._call("light", "turn_on", { brightness_pct: v });
    } else if (d === "cover") this._call("cover", "set_cover_position", { position: this._config.invert_position === true ? 100 - v : v });
    else if (d === "fan") {
      if (v <= 0) this._call("fan", "turn_off");
      else this._call("fan", "set_percentage", { percentage: v });
    } else if (d === "media_player") this._call("media_player", "volume_set", { volume_level: v / 100 });
    this._preview = v;
    clearTimeout(this._previewTimer);
    /* Keep showing the chosen value until the state catches up (or a short while). */
    this._previewTimer = setTimeout(() => {
      this._preview = null;
      this._update();
    }, EC_PREVIEW_HOLD);
  }

  _action(which) {
    const cfg = this._config;
    const action = which === "tap" ? cfg.tap_action || ecDefaultTap(this._mode.domain, cfg.control_type) : cfg.hold_action || { action: "none" };
    const name = action.action || "none";
    if (name === "none") return;
    /* Without an entity there is nothing to toggle or show details of. */
    if (!cfg.entity && (name === "toggle" || name === "more-info")) return;
    if (which === "tap") this._ripple();
    if (name === "toggle" && which === "tap") {
      this._toggle();
      return;
    }
    this.dispatchEvent(
      new CustomEvent("hass-action", {
        bubbles: true,
        composed: true,
        detail: { config: { entity: this._ctlId(), tap_action: which === "tap" ? action : cfg.tap_action, hold_action: cfg.hold_action }, action: which },
      })
    );
  }

  /* ----- gestures ----- */

  _bindTile() {
    const tile = this._tile;
    tile.addEventListener("pointerdown", (e) => this._down(e));
    tile.addEventListener("pointermove", (e) => this._move(e));
    tile.addEventListener("pointerup", (e) => this._up(e));
    tile.addEventListener("pointercancel", () => this._cancel());
    tile.addEventListener("contextmenu", (e) => e.preventDefault());
    tile.addEventListener("keydown", (e) => this._key(e));
  }

  _down(e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (this._stateObj() && this._stateObj().state === "unavailable") return;
    this._g = { x: e.clientX, y: e.clientY, dragging: false, hold: false, moved: false, id: e.pointerId, wasOpen: Boolean(this._list) };
    clearTimeout(this._holdTimer);
    /* A long press is never a tap, even when there is no hold action (then it does nothing). */
    this._holdTimer = setTimeout(() => {
      if (this._g && !this._g.moved) {
        this._g.hold = true;
        /* The ripple marks that the hold time was reached, whether or not there is a hold action. */
        this._tapAt = { x: this._g.x, y: this._g.y };
        this._ripple();
        this._tapAt = null;
      }
    }, EC_HOLD_MS);
  }

  _move(e) {
    const g = this._g;
    if (!g) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (!g.moved && (Math.abs(dx) > EC_DRAG_PX || Math.abs(dy) > EC_DRAG_PX)) {
      g.moved = true;
      clearTimeout(this._holdTimer);
      if (this._mode.kind === "slider" && Math.abs(dx) > Math.abs(dy)) {
        g.dragging = true;
        try {
          this._tile.setPointerCapture(g.id);
        } catch (err) {
          /* capture can fail for synthetic pointers */
        }
        this._tile.classList.add("dragging");
        /* A stepped slider (a fan) glides between steps instead of jumping. */
        this._tile.classList.toggle("stepped", ecStep(this._mode.domain, this._stateObj()) > 1);
      }
    }
    if (g.dragging) {
      this._preview = this._valueAt(e.clientX);
      this._update();
    }
  }

  _up(e) {
    const g = this._g;
    clearTimeout(this._holdTimer);
    this._g = null;
    if (!g) return;
    this._tile.classList.remove("dragging");
    if (g.dragging) {
      this._haptic();
      this._commit(this._valueAt(e.clientX));
      return;
    }
    /* The hold action runs when the finger or button is released, so what it opens (a popup) never receives the release. */
    if (g.hold && !g.moved) {
      this._action("hold");
      return;
    }
    if (!g.moved && !g.hold) {
      /* A press on the tile while its list is open closes the list instead of reopening it. */
      if (g.wasOpen) this._closeList();
      else {
        this._tapAt = { x: e.clientX, y: e.clientY };
        this._action("tap");
        this._tapAt = null;
      }
    }
  }

  _cancel() {
    clearTimeout(this._holdTimer);
    if (this._g && this._g.dragging) {
      this._preview = null;
      this._update();
    }
    this._g = null;
    this._tile.classList.remove("dragging");
  }

  /* A quick ripple from the tap to the edges of the tile; the fill follows a moment later. */
  /* A light tick on the phone (Home Assistant's "haptic" event on the window, which the Companion app turns into a
     vibration) wherever the card shows a ripple, when a slider is released, and on the strip and list buttons.
     `haptic: false` turns it off for the card; without it, `--entity-control-card-haptic: false` in the theme does. */
  _haptic() {
    ecHaptic(this, this._config);
  }

  _ripple() {
    this._haptic();
    const tile = this._tile;
    if (!tile || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    const rect = tile.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const at = this._tapAt;
    const x = at ? at.x - rect.left : rect.width / 2;
    const y = at ? at.y - rect.top : rect.height / 2;
    const reach = Math.ceil(Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y)));
    const rip = document.createElement("div");
    rip.className = "rip";
    rip.style.cssText = `left:${x - reach}px;top:${y - reach}px;width:${2 * reach}px;height:${2 * reach}px`;
    if (this._fill) this._fill.after(rip);
    else tile.prepend(rip);
    tile.classList.add("tapped");
    clearTimeout(this._tappedTimer);
    this._tappedTimer = setTimeout(() => tile.classList.remove("tapped"), EC_RIPPLE_MS + 500);
    rip.addEventListener("animationend", () => rip.remove(), { once: true });
    setTimeout(() => rip.remove(), EC_RIPPLE_MS + 200);
  }

  _valueAt(clientX) {
    const rect = this._tile.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    return ecSnap(this._mode.domain, this._stateObj(), pct);
  }

  _key(e) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (this._list) this._closeList();
      else this._action("tap");
    } else if (this._mode.kind === "slider" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const stateObj = this._stateObj();
      const now = this._preview !== null ? this._preview : this._level(stateObj);
      const step = this._mode.domain === "fan" ? ecStep("fan", stateObj) : 5;
      const next = ecSnap(this._mode.domain, stateObj, now + (e.key === "ArrowRight" ? step : -step));
      this._commit(next);
      this._update();
    }
  }
}

if (!customElements.get("entity-control-card")) Object.assign(EntityControlCard.prototype, EC_POPUP_METHODS);
customElements.define("entity-control-card", EntityControlCard);

/* ---------- editor ---------- */

const EC_LABELS = {
  entity: "Entity",
  attribute: "Attribute",
  state_entity: "State entity",
  name: "Name",
  icon: "Icon",
  control_type: "Control type",
  show_icon: "Show icon",
  show_state: "Show state",
  show_temperature_when_off: "Show the temperature when off",
  icon_animation: "Spin the icon while on",
  disable_state_style: "Always look inactive",
  invert_position: "Flip cover position",
  layout: "Layout",
  show_header: "Show the area and name at the top",
  show_area: "Show the area in the header",
  show_colors: "Show the color swatches",
  show_effects: "Show the effect list",
  show_controls: "Show controls",
  height: "Height",
  color: "Color",
  tap_action: "Tap action",
  hold_action: "Hold action",
  haptic: "Haptic feedback",
  secondary: "Secondary text",
  controls: "Controls",
  type: "Control kind",
  step: "Step",
  modes: "Modes",
  entities: "Switches",
  toggle_target: "Tap toggles",
  when: "Rules",
  attribute: "Attribute (instead of the state)",
  state: "State is",
  state_not: "State is not",
};

const EC_PLAYER_SCHEMA = [
  { name: "entity", required: true, selector: { entity: { domain: "media_player" } } },
  { name: "name", selector: { text: {} } },
  { name: "icon", selector: { icon: {} } },
];
const EC_RULE_SCHEMA = [
  { name: "entity", selector: { entity: {} } },
  { name: "attribute", selector: { text: {} } },
  { name: "state", selector: { text: { multiple: true } } },
  { name: "state_not", selector: { text: { multiple: true } } },
];
const EC_PLAYER_HELP = {
  entity: "The first player whose rules match drives the tile. A player without rules always matches, so put it last.",
  name: "Optional. Replaces the tile's name while this player drives it.",
  icon: "Optional. Without it the player's own icon shows.",
};

const EC_CONTROL_LABELS = { setpoint: "Setpoint + and -", modes: "Mode buttons", switches: "Switch buttons", volume: "Volume + and -", none: "None" };

const EC_HELPERS = {
  name: "Leave empty for the entity's name. Names that are templates, and no name at all (an empty text), are written in YAML.",
  icon: "Leave empty for the entity's icon. Templates, and none to hide the icon, are written in YAML.",
  state_entity: "Optional. Every state display (on or off, the fill, the second line) follows this entity, or one of its attributes, instead of the main entity.",
  disable_state_style: "The tile never shows a fill or an active icon.",
  layout: "Light, fan, cover and camera. Popup is the body of a more-info style dialog with no background of its own. For a Browser Mod popup.",
  show_colors: "Popup only. Lights that support color.",
  show_effects: "Popup only. Lights that have effects.",
  show_header: "Popup only. A Browser Mod popup with a title already has a header; leave this off then.",
  invert_position: "The slider shows how closed the cover is: full means closed, and dragging right closes it. The percentage shown flips too.",
  icon_animation: "Fan only.",
  show_controls: "Cover, thermostat and media player. The strip at the end. When off, nothing from Controls shows.",
  secondary: "auto, none, or any text. Auto shows the state.",
  step: "Degrees for the setpoint, percent for the volume. Empty uses the thermostat's own step (volume: 5).",
  modes: "Leave empty for every mode the thermostat supports.",
  toggle_target: "Media player only: play and pause, or power.",
  control_type: "None makes the tile only run its tap and hold actions: no slider, strip or list, and the entity is optional (then the tile always looks inactive). Auto picks a slider for dimmable lights, covers with position and fans with speed, a toggle for everything else. A slider needs that support, otherwise the card stays a toggle.",
  height: "A number (pixels) or any CSS length.",
  color: "Any CSS color. Defaults to the light's own color or the theme's active color.",
  hold_action: "Default: none. Use More info for the stock dialog, or Fire DOM event for a Browser Mod popup.",
  haptic: "A light tick on a phone (Home Assistant app) when you tap, release the slider or press a button. Off for this card only; a theme can turn it off for all cards.",
};

class EntityControlCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = { type: "custom:entity-control-card" };
    this._hass = null;
    this._built = false;
  }

  setConfig(config) {
    this._config = config || { type: "custom:entity-control-card" };
    if (!this._built) this._build();
    this._refresh();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
    this.shadowRoot.querySelectorAll(".players ha-form").forEach((f) => (f.hass = hass));
  }

  _domain() {
    return ecDomain(this._config.entity);
  }

  _hvacModes() {
    const st = this._hass && this._hass.states && this._hass.states[this._config.entity];
    return (st && st.attributes && st.attributes.hvac_modes) || ["off", "heat", "cool", "heat_cool", "auto", "dry", "fan_only"];
  }

  _controlsSchema(data) {
    const d = this._domain();
    const types = EC_CONTROL_TYPES[d];
    const c = data.controls && typeof data.controls === "object" ? data.controls : {};
    const eff = c.type || (d === "climate" ? "setpoint" : "volume");
    const sub = [{ name: "type", selector: { select: { mode: "dropdown", options: types.map((t) => ({ value: t, label: EC_CONTROL_LABELS[t] })) } } }];
    if (eff === "setpoint" || eff === "volume") sub.push({ name: "step", selector: { number: { min: 0.1, max: 20, step: 0.1, mode: "box" } } });
    if (eff === "modes") sub.push({ name: "modes", selector: { select: { multiple: true, mode: "list", options: this._hvacModes().map((m) => ({ value: m, label: ecCap(m) })) } } });
    if (eff === "switches") sub.push({ name: "entities", selector: { entity: { multiple: true, domain: ["switch", "light", "input_boolean", "fan"] } } });
    return { type: "expandable", name: "controls", title: "Controls", icon: "mdi:tune", schema: sub };
  }

  _schema(data) {
    const d = this._domain();
    const features = [
      { name: "show_icon", selector: { boolean: {} } },
      { name: "show_state", selector: { boolean: {} } },
      ...(d === "climate" ? [{ name: "show_temperature_when_off", selector: { boolean: {} } }] : []),
      { name: "disable_state_style", selector: { boolean: {} } },
      {
        type: "expandable",
        name: "state_entity",
        title: "State entity",
        icon: "mdi:state-machine",
        schema: [
          ecIsTemplate(data.state_entity && data.state_entity.entity)
            ? { name: "entity", selector: { text: { multiline: true } } }
            : { name: "entity", selector: { entity: {} } },
          ...(ecIsTemplate(data.state_entity && data.state_entity.entity) ? [] : [{ name: "attribute", selector: { attribute: {} }, context: { filter_entity: "entity" } }]),
        ],
      },
    ];
    if (EC_POP_DOMAINS.includes(d)) features.push({ name: "layout", selector: { select: { mode: "dropdown", options: [{ value: "tile", label: "Tile" }, { value: "popup", label: "Popup (for a Browser Mod popup)" }] } } });
    if (EC_POP_DOMAINS.includes(d) && (data.layout === "popup" || data.popup_mode === true)) {
      features.push({ name: "show_header", selector: { boolean: {} } }, { name: "show_area", selector: { boolean: {} } });
      if (d === "light") features.push({ name: "show_colors", selector: { boolean: {} } }, { name: "show_effects", selector: { boolean: {} } });
    }
    if (d === "fan") features.push({ name: "icon_animation", selector: { boolean: {} } });
    if (d === "cover") features.push({ name: "invert_position", selector: { boolean: {} } });
    if (d === "cover" || d === "climate" || d === "media_player") features.push({ name: "show_controls", selector: { boolean: {} } });
    if (d === "media_player") {
      features.push({
        name: "toggle_target",
        selector: { select: { mode: "dropdown", options: [{ value: "playback", label: "Play and pause" }, { value: "power", label: "Power" }] } },
      });
    }
    const typed = !["climate", "input_select", "select"].includes(d);
    /* Nameless expandable groups write their fields straight into the top-level data. */
    return [
      { name: "entity", selector: { entity: { domain: ["light", "fan", "switch", "cover", "input_boolean", "climate", "media_player", "input_select", "select"] } } },
      data.entity ? { name: "name", selector: { entity_name: {} }, context: { entity: "entity" } } : { name: "name", selector: { text: {} } },
      { name: "icon", selector: { icon: {} }, context: { icon_entity: "entity" } },
      { name: "secondary", selector: { text: {} } },
      {
        name: "control_type",
        selector: {
          select: {
            mode: "dropdown",
            options: [
              { value: "auto", label: "Auto" },
              ...(typed
                ? [
                    { value: "toggle", label: d === "media_player" ? "Volume buttons" : "Toggle" },
                    { value: "slider", label: d === "media_player" ? "Volume slider" : "Slider" },
                  ]
                : []),
              { value: "none", label: "None (actions only)" },
            ],
          },
        },
      },
      ...(EC_CONTROL_TYPES[d] ? [this._controlsSchema(data)] : []),
      { type: "expandable", name: "features", flatten: true, title: "Features", icon: "mdi:tune-variant", schema: features },
      {
        type: "expandable",
        name: "appearance",
        flatten: true,
        title: "Appearance",
        icon: "mdi:palette-outline",
        schema: [
          { name: "height", selector: { text: {} } },
          { name: "color", selector: { text: {} } },
        ],
      },
      {
        type: "expandable",
        name: "interactions",
        flatten: true,
        title: "Interactions",
        icon: "mdi:gesture-tap",
        schema: [
          { name: "tap_action", selector: { ui_action: {} } },
          { name: "hold_action", selector: { ui_action: {} } },
          { name: "haptic", selector: { boolean: {} } },
        ],
      },
    ];
  }

  _build() {
    this._built = true;
    this.shadowRoot.innerHTML = `
      <style>
        ha-form { display: block; }
        ha-expansion-panel.players { display: block; margin-top: 16px; }
        .inner { padding: 0 8px 8px; }
        .help { color: var(--secondary-text-color); font-size: 12px; margin-bottom: 8px; }
        .tabs { display: flex; align-items: center; border-bottom: 1px solid var(--divider-color); overflow-x: auto; }
        .tab { appearance: none; background: none; border: 0; border-bottom: 2px solid transparent; color: var(--secondary-text-color); font: inherit; font-weight: 500; padding: 12px 16px; cursor: pointer; flex: 0 0 auto; }
        .tab.active { color: var(--primary-color); border-bottom-color: var(--primary-color); }
        .tab.add { margin-left: auto; padding: 8px 12px; }
        .toolbar { display: flex; align-items: center; justify-content: flex-end; gap: 4px; padding: 8px 0; color: var(--secondary-text-color); }
        .iconbtn { appearance: none; background: none; border: 0; border-radius: 50%; width: 40px; height: 40px; padding: 0; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: inherit; }
        .iconbtn:hover { background: var(--secondary-background-color); }
        .iconbtn[disabled] { opacity: 0.35; cursor: default; pointer-events: none; }
        .rulebox { border: 1px solid var(--divider-color); border-radius: 8px; padding: 8px 12px; margin: 8px 0; }
        .rulebox button, .addrule { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color); cursor: pointer; }
        h4 { margin: 12px 0 6px; font-size: 13px; font-weight: 500; color: var(--secondary-text-color); }
        [hidden] { display: none !important; }
      </style>
      <ha-form id="main"></ha-form>
      <ha-expansion-panel class="players" outlined header="Players (follow the first match)" hidden>
        <div class="inner">
          <div class="help">One media button for several players. The first player whose rules match drives the tile.</div>
          <div class="tabs"></div>
          <div class="toolbar"></div>
          <div class="pbody"></div>
        </div>
      </ha-expansion-panel>`;
    this._pSel = 0;
    this._pSig = null;
    this._form = this.shadowRoot.querySelector("#main");
    this._form.computeLabel = (s) => EC_LABELS[s.name] || s.name;
    this._form.computeHelper = (s) => {
      const h = EC_HELPERS[s.name];
      const d = EC_DEFAULTS[s.name];
      if (h && d !== undefined) return `${h} (Default: ${d})`;
      if (h) return h;
      return d !== undefined ? `Default: ${d}` : undefined;
    };
    this._form.addEventListener("value-changed", (ev) => this._changed(ev));
    if (this._hass) this._form.hass = this._hass;
  }

  _refresh() {
    const data = { ...this._config };
    for (const key of Object.keys(EC_DEFAULTS)) {
      if (data[key] === undefined || data[key] === null) data[key] = EC_DEFAULTS[key];
    }
    if (!data.hold_action) data.hold_action = { action: "none" };
    data.state_entity = typeof data.state_entity === "string" ? { entity: data.state_entity } : data.state_entity && typeof data.state_entity === "object" ? { ...data.state_entity } : {};
    if (!data.tap_action) data.tap_action = ecDefaultTap(this._domain(), data.control_type);
    if (EC_CONTROL_TYPES[this._domain()]) {
      const raw = data.controls;
      const dflt = this._domain() === "climate" ? "setpoint" : "volume";
      data.controls = raw === "none" ? { type: "none" } : raw && typeof raw === "object" ? { ...raw, type: raw.type || dflt } : { type: dflt };
    }
    this._form.data = data;
    this._form.schema = this._schema(data);
    this._renderPlayers();
  }

  /* ---- players: a tab per player, with its rules ---- */
  _playerList() {
    const list = this._config.players;
    return Array.isArray(list) ? list.map((p) => (typeof p === "string" ? { entity: p } : p)) : [];
  }

  _ruleList(p) {
    const w = p && p.when;
    return w === undefined || w === null ? [] : Array.isArray(w) ? w : [w];
  }

  _emitConfig(out) {
    this._config = out;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: out }, bubbles: true, composed: true }));
    this._refresh();
  }

  _setPlayers(list, select) {
    if (select !== undefined) this._pSel = select;
    const { players: _p, ...rest } = this._config;
    this._emitConfig(list.length ? { ...rest, players: list } : rest);
  }

  _setRules(rules) {
    const cur = this._playerList();
    const { when: _w, ...rest } = cur[this._pSel] || {};
    cur[this._pSel] = rules.length === 0 ? rest : { ...rest, when: rules.length === 1 ? rules[0] : rules };
    this._setPlayers(cur);
  }

  _renderPlayers() {
    const panel = this.shadowRoot.querySelector("ha-expansion-panel.players");
    if (!panel) return;
    panel.hidden = this._domain() !== "media_player";
    if (panel.hidden) return;
    const ps = this._playerList();
    if (this._pSel >= ps.length) this._pSel = Math.max(0, ps.length - 1);
    const sel = this._pSel;
    const tabs = panel.querySelector(".tabs");
    tabs.innerHTML = "";
    ps.forEach((p, i) => {
      const b = document.createElement("button");
      b.className = `tab${i === sel ? " active" : ""}`;
      b.textContent = String(i + 1);
      b.title = p.name || p.entity || "";
      b.addEventListener("click", () => {
        this._pSel = i;
        this._renderPlayers();
      });
      tabs.appendChild(b);
    });
    const add = document.createElement("button");
    add.className = "tab add";
    add.title = "Add a player";
    add.innerHTML = '<ha-icon icon="mdi:plus"></ha-icon>';
    add.addEventListener("click", () => this._setPlayers([...ps, { entity: this._config.entity || "" }], ps.length));
    tabs.appendChild(add);

    const bar = panel.querySelector(".toolbar");
    bar.innerHTML = "";
    bar.hidden = !ps.length;
    const body = panel.querySelector(".pbody");
    if (!ps.length) {
      this._pSig = null;
      body.innerHTML = "";
      return;
    }
    const btn = (icon, title, cls, action, disabled) => {
      const b = document.createElement("button");
      b.className = `iconbtn ${cls}`;
      b.title = title;
      b.disabled = !!disabled;
      b.innerHTML = `<ha-icon icon="${icon}"></ha-icon>`;
      b.addEventListener("click", action);
      bar.appendChild(b);
    };
    const swap = (to) => {
      const cur = ps.slice();
      [cur[sel], cur[to]] = [cur[to], cur[sel]];
      this._setPlayers(cur, to);
    };
    btn("mdi:arrow-left", "Move before", "prev", () => swap(sel - 1), sel === 0);
    btn("mdi:arrow-right", "Move after", "next", () => swap(sel + 1), sel === ps.length - 1);
    btn("mdi:content-copy", "Duplicate", "copy", () => {
      const cur = ps.slice();
      cur.splice(sel + 1, 0, { ...ps[sel] });
      this._setPlayers(cur, sel + 1);
    });
    btn("mdi:delete", "Delete", "delete", () => {
      const cur = ps.slice();
      cur.splice(sel, 1);
      this._setPlayers(cur, Math.max(0, sel - 1));
    });

    const p = ps[sel] || {};
    const sig = `${sel}|${this._ruleList(p).length}`;
    if (sig !== this._pSig) {
      this._pSig = sig;
      body.innerHTML = "";
      const pf = document.createElement("ha-form");
      pf.className = "pform";
      pf.schema = EC_PLAYER_SCHEMA;
      pf.computeLabel = (sc) => EC_LABELS[sc.name] || sc.name;
      pf.computeHelper = (sc) => EC_PLAYER_HELP[sc.name];
      pf.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        if (!ev.detail || !ev.detail.value) return;
        const cur = this._playerList();
        const v = ev.detail.value;
        const next = { ...cur[this._pSel], entity: v.entity };
        for (const k of ["name", "icon"]) {
          if (typeof v[k] === "string" && v[k] !== "") next[k] = v[k];
          else delete next[k];
        }
        cur[this._pSel] = next;
        this._setPlayers(cur);
      });
      const h = document.createElement("h4");
      h.textContent = "Rules (all must match)";
      const rules = document.createElement("div");
      this._ruleList(p).forEach((_, r) => {
        const rb = document.createElement("div");
        rb.className = "rulebox";
        const rf = document.createElement("ha-form");
        rf.schema = EC_RULE_SCHEMA;
        rf.computeLabel = (sc) => EC_LABELS[sc.name] || sc.name;
        rf.addEventListener("value-changed", (ev) => {
          ev.stopPropagation();
          if (!ev.detail || !ev.detail.value) return;
          const rs = this._ruleList(this._playerList()[this._pSel]).slice();
          const out = {};
          for (const [k, v] of Object.entries(ev.detail.value)) {
            if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) continue;
            out[k] = v;
          }
          rs[r] = out;
          this._setRules(rs);
        });
        const rm = document.createElement("button");
        rm.className = "rmrule";
        rm.textContent = "Remove this rule";
        rm.addEventListener("click", () => {
          const rs = this._ruleList(this._playerList()[this._pSel]).slice();
          rs.splice(r, 1);
          this._setRules(rs);
        });
        rb.append(rf, rm);
        rules.appendChild(rb);
      });
      const addRule = document.createElement("button");
      addRule.className = "addrule";
      addRule.textContent = "Add a rule";
      addRule.addEventListener("click", () => this._setRules([...this._ruleList(this._playerList()[this._pSel]), {}]));
      body.append(pf, h, rules, addRule);
    }
    const pf = body.querySelector("ha-form.pform");
    pf.data = { entity: p.entity || "", name: p.name || "", icon: p.icon || "" };
    [...body.querySelectorAll(".rulebox ha-form")].forEach((rf, r) => (rf.data = this._ruleList(p)[r] || {}));
    if (this._hass) [pf, ...body.querySelectorAll(".rulebox ha-form")].forEach((f) => (f.hass = this._hass));
  }

  _changed(ev) {
    ev.stopPropagation();
    const value = ev.detail && ev.detail.value;
    if (!value) return;
    const out = { type: this._config.type || "custom:entity-control-card" };
    const d = ecDomain(value.entity);
    const dflt = d === "climate" ? "setpoint" : "volume";
    const defaultTap = ecDefaultTap(d, value.control_type).action;
    for (const [key, v] of Object.entries(value)) {
      if (v === undefined || v === null || v === "") continue;
      if (EC_DEFAULTS[key] !== undefined && v === EC_DEFAULTS[key]) continue;
      if (key === "controls") {
        if (!EC_CONTROL_TYPES[d] || typeof v !== "object") continue;
        const kind = v.type || dflt;
        const keep = { setpoint: ["step"], volume: ["step"], modes: ["modes"], switches: ["entities"], none: [] }[kind] || [];
        const cleaned = {};
        if (kind !== dflt) cleaned.type = kind;
        for (const k of keep) if (v[k] !== undefined && v[k] !== null && v[k] !== "" && !(Array.isArray(v[k]) && !v[k].length)) cleaned[k] = v[k];
        if (Object.keys(cleaned).length) out.controls = { type: kind, ...cleaned };
        continue;
      }
      if (key === "state_entity") {
        const src = ecStateSource({ state_entity: v });
        if (src) out.state_entity = src.attribute ? { entity: src.entity, attribute: src.attribute } : { entity: src.entity };
        continue;
      }
      if (key === "toggle_target" && (d !== "media_player" || v === "playback")) continue;
      if (key === "tap_action" && v && v.action === defaultTap && Object.keys(v).length === 1) continue;
      if (key === "hold_action" && v && v.action === "none" && Object.keys(v).length === 1) continue;
      out[key] = v;
    }
    this._config = out;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: out }, bubbles: true, composed: true }));
    this._refresh();
  }
}

if (!customElements.get("entity-control-card-editor")) customElements.define("entity-control-card-editor", EntityControlCardEditor);

/*
 * entity-control-badge: the same templates and actions as the tile, as a small pill for a view's badge row.
 *
 *   type: custom:entity-control-badge
 *   entity: sensor.x        # optional; without `state` the badge shows the entity's own state
 *   state: "{{ ... }}"      # the text (a template or plain text)
 *   icon: "{{ ... }}"       # an icon name (a template or plain text); else the entity's icon
 *   color: "{{ ... }}"      # the icon's colour (a template or a CSS colour); empty means the theme colour
 *   transparent: false      # true removes the pill's background
 *   haptic: true            # false turns off the tick on tap and hold (a phone)
 *   tap_action / hold_action
 */
const EC_BADGE_FIELDS = ["state", "icon", "color"];
const EC_BADGE_HOLD_MS = 500;

class EntityControlBadge extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._tpl = {};
    this._holdTimer = null;
    this._held = false;
    this._icon = null;
  }

  /* The picker previews the badge with a sensor: one that has a unit if there is one, else any sensor, else the first entity offered. */
  static getStubConfig(hass, entities) {
    const states = (hass && hass.states) || {};
    const sensors = Object.keys(states).filter((e) => e.startsWith("sensor."));
    const id = sensors.find((e) => states[e] && states[e].attributes && states[e].attributes.unit_of_measurement) || sensors[0] || (entities && entities[0]) || "";
    return { type: "custom:entity-control-badge", entity: id };
  }

  static getConfigForm() {
    const labels = { entity: "Entity", state: "State text", icon: "Icon", color: "Icon colour", transparent: "No background", tap_action: "Tap action", hold_action: "Hold action", haptic: "Haptic feedback" };
    const helpers = {
      state: "Plain text or a template. Empty shows the entity's own state.",
      icon: "An icon name such as mdi:water, or a template. Empty uses the entity's icon.",
      color: "A CSS colour, or a template that gives one. Empty uses the theme colour.",
      haptic: "A light tick on a phone (Home Assistant app) when you tap, and when a long press reaches the hold time. Off for this badge only.",
    };
    return {
      schema: [
        { name: "entity", selector: { entity: {} } },
        { name: "state", selector: { text: {} } },
        { name: "icon", selector: { text: {} } },
        { name: "color", selector: { text: {} } },
        { type: "expandable", name: "appearance", flatten: true, title: "Appearance", icon: "mdi:palette-outline", schema: [{ name: "transparent", selector: { boolean: {} } }] },
        {
          type: "expandable",
          name: "interactions",
          flatten: true,
          title: "Interactions",
          icon: "mdi:gesture-tap",
          schema: [
            { name: "tap_action", selector: { ui_action: {} } },
            { name: "hold_action", selector: { ui_action: {} } },
            { name: "haptic", selector: { boolean: {} } },
          ],
        },
      ],
      computeLabel: (item) => labels[item.name] || item.name,
      computeHelper: (item) => helpers[item.name],
    };
  }

  setConfig(config) {
    if (!config || typeof config !== "object") throw new Error("entity-control-badge: invalid configuration.");
    if (config.entity !== undefined && config.entity !== null && config.entity !== "" && (typeof config.entity !== "string" || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(config.entity))) {
      throw new Error("entity-control-badge: 'entity' must be an entity id such as sensor.temperature.");
    }
    for (const k of EC_BADGE_FIELDS) {
      if (config[k] !== undefined && config[k] !== null && typeof config[k] !== "string") throw new Error(`entity-control-badge: '${k}' must be text or a template.`);
    }
    if (config.transparent !== undefined && typeof config.transparent !== "boolean") throw new Error("entity-control-badge: 'transparent' must be true or false.");
    if (config.haptic !== undefined && config.haptic !== null && typeof config.haptic !== "boolean") throw new Error("entity-control-badge: 'haptic' must be true or false.");
    for (const k of ["tap_action", "hold_action"]) {
      if (config[k] !== undefined && (!config[k] || typeof config[k] !== "object" || Array.isArray(config[k]))) throw new Error(`entity-control-badge: '${k}' must be an action.`);
    }
    this._config = { ...config, entity: config.entity || undefined };
    this._icon = null;
    this.shadowRoot.innerHTML = `
      <style>
        :host{display:inline-block;vertical-align:top}
        .b{box-sizing:border-box;display:flex;align-items:center;gap:8px;height:var(--ha-badge-size,36px);padding:0 12px 0 8px;border-radius:var(--ha-badge-border-radius,calc(var(--ha-badge-size,36px) / 2));background:var(--entity-control-badge-background,var(--ha-card-background,var(--card-background-color,#1c1c1c)));border:var(--entity-control-badge-border,var(--ha-card-border-width,1px) var(--ha-card-border-style,solid) var(--ha-card-border-color,var(--divider-color,transparent)));box-shadow:var(--entity-control-badge-box-shadow,var(--ha-card-box-shadow,none));-webkit-backdrop-filter:var(--entity-control-badge-backdrop-filter,var(--ha-card-backdrop-filter,none));backdrop-filter:var(--entity-control-badge-backdrop-filter,var(--ha-card-backdrop-filter,none));color:var(--primary-text-color);font-size:14px;font-weight:500;line-height:1;white-space:nowrap;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;cursor:default}
        .b.act{cursor:pointer}
        .b.plain{background:none;border-color:transparent;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
        .b.noic{padding-left:12px}
        .b.notx{padding:0 8px}
        .b:focus-visible{outline:2px solid var(--primary-color)}
        .ic{display:flex;align-items:center;--mdc-icon-size:20px;color:var(--ec-badge-color,inherit)}
        [hidden]{display:none!important}
      </style>
      <div class="b" role="button" tabindex="0"><span class="ic" hidden></span><span class="tx" hidden></span></div>`;
    this._el = this.shadowRoot.querySelector(".b");
    this._iconEl = this.shadowRoot.querySelector(".ic");
    this._txEl = this.shadowRoot.querySelector(".tx");
    this._bind();
    this._syncTemplates();
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._syncTemplates();
    this._update();
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._syncTemplates();
  }

  disconnectedCallback() {
    this._dropTemplates();
    clearTimeout(this._holdTimer);
  }

  /* ----- templates ----- */

  _dropTemplates() {
    for (const t of Object.values(this._tpl || {})) {
      t.dead = true;
      Promise.resolve(t.unsub).then((u) => typeof u === "function" && u()).catch(() => {});
    }
    this._tpl = {};
  }

  _syncTemplates() {
    const cfg = this._config;
    const conn = this._hass && this._hass.connection;
    if (!cfg || !conn || !conn.subscribeMessage || !this.isConnected) return;
    for (const field of EC_BADGE_FIELDS) {
      const want = ecIsTemplate(cfg[field]) ? cfg[field] : null;
      const cur = this._tpl[field];
      if (cur && cur.template === want && cur.entity === cfg.entity) continue;
      if (cur) {
        cur.dead = true;
        Promise.resolve(cur.unsub).then((u) => typeof u === "function" && u()).catch(() => {});
        delete this._tpl[field];
      }
      if (!want) continue;
      const rec = { template: want, entity: cfg.entity, value: undefined, dead: false, unsub: null };
      this._tpl[field] = rec;
      rec.unsub = conn.subscribeMessage(
        (msg) => {
          if (rec.dead) return;
          rec.value = msg && msg.result !== undefined && msg.result !== null ? String(msg.result).trim() : "";
          this._update();
        },
        { type: "render_template", template: want, variables: { entity: cfg.entity || "" }, report_errors: false }
      );
      if (rec.unsub && rec.unsub.catch) rec.unsub.catch(() => { rec.value = ""; });
    }
  }

  /* The rendered text of a template, or the plain config value. */
  _val(field) {
    const v = this._config[field];
    if (!ecIsTemplate(v)) return typeof v === "string" ? v.trim() : "";
    const t = this._tpl[field];
    return t && typeof t.value === "string" ? t.value : "";
  }

  /* ----- display ----- */

  _update() {
    if (!this._config || !this._el) return;
    const cfg = this._config;
    const st = cfg.entity && this._hass && this._hass.states ? this._hass.states[cfg.entity] : undefined;
    this._el.classList.toggle("plain", cfg.transparent === true);
    this._el.classList.toggle("act", this._hasAction("tap") || this._hasAction("hold"));

    let text = "";
    if (cfg.state !== undefined && cfg.state !== null && cfg.state !== "") text = this._val("state");
    else if (st) {
      const unit = st.attributes && st.attributes.unit_of_measurement;
      text = this._hass.formatEntityState ? this._hass.formatEntityState(st) : `${st.state}${unit ? ` ${unit}` : ""}`;
    }
    this._txEl.textContent = text;
    this._txEl.hidden = !text;

    const name = this._val("icon");
    const wantState = Boolean(!name && st && customElements.get("ha-state-icon"));
    let key = name || (st && st.attributes && st.attributes.icon) || "";
    const kind = wantState ? "state" : key ? "plain" : "none";
    if (kind === "none") {
      this._iconEl.hidden = true;
      if (this._icon) {
        this._icon.remove();
        this._icon = null;
      }
    } else {
      if (this._icon && this._icon.getAttribute("data-kind") !== kind) {
        this._icon.remove();
        this._icon = null;
      }
      if (!this._icon) {
        this._icon = document.createElement(kind === "state" ? "ha-state-icon" : "ha-icon");
        this._icon.setAttribute("data-kind", kind);
        this._iconEl.appendChild(this._icon);
      }
      if (kind === "state") {
        this._icon.hass = this._hass;
        this._icon.stateObj = st;
      } else this._icon.setAttribute("icon", key);
      this._iconEl.hidden = false;
    }
    const color = this._val("color");
    if (color) this._iconEl.style.setProperty("--ec-badge-color", color);
    else this._iconEl.style.removeProperty("--ec-badge-color");
    this._el.classList.toggle("noic", this._iconEl.hidden);
    this._el.classList.toggle("notx", this._txEl.hidden && !this._iconEl.hidden);
    if (text) this._el.setAttribute("aria-label", text);
    else this._el.removeAttribute("aria-label");
  }

  /* ----- actions ----- */

  _actionOf(which) {
    const cfg = this._config;
    if (which === "tap") return cfg.tap_action || (cfg.entity ? { action: "more-info" } : { action: "none" });
    return cfg.hold_action || { action: "none" };
  }

  _hasAction(which) {
    const name = this._actionOf(which).action || "none";
    if (name === "none") return false;
    return !(!this._config.entity && (name === "toggle" || name === "more-info"));
  }

  _action(which) {
    if (!this._hasAction(which)) return;
    const cfg = this._config;
    const action = this._actionOf(which);
    this.dispatchEvent(
      new CustomEvent("hass-action", {
        bubbles: true,
        composed: true,
        detail: { config: { entity: cfg.entity, tap_action: which === "tap" ? action : cfg.tap_action, hold_action: cfg.hold_action }, action: which },
      })
    );
  }

  _bind() {
    const el = this._el;
    el.addEventListener("pointerdown", (e) => {
      this._held = false;
      this._start = { x: e.clientX, y: e.clientY };
      clearTimeout(this._holdTimer);
      if (!this._hasAction("hold")) return;
      this._holdTimer = setTimeout(() => {
        this._held = true;
        ecHaptic(this, this._config);
      }, EC_BADGE_HOLD_MS);
    });
    el.addEventListener("pointermove", (e) => {
      if (this._start && Math.hypot(e.clientX - this._start.x, e.clientY - this._start.y) > EC_DRAG_PX) clearTimeout(this._holdTimer);
    });
    /* The hold action runs on release, so what it opens (a popup) never receives the release. */
    el.addEventListener("pointerup", () => {
      clearTimeout(this._holdTimer);
      if (this._held && this._hasAction("hold")) this._action("hold");
    });
    for (const t of ["pointercancel", "pointerleave"]) {
      el.addEventListener(t, () => {
        clearTimeout(this._holdTimer);
        this._held = false;
      });
    }
    el.addEventListener("contextmenu", (e) => {
      if (this._hasAction("hold")) e.preventDefault();
    });
    el.addEventListener("click", () => {
      if (this._held) {
        this._held = false;
        return;
      }
      if (this._hasAction("tap")) ecHaptic(this, this._config);
      this._action("tap");
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this._action("tap");
      }
    });
  }
}

if (!customElements.get("entity-control-badge")) customElements.define("entity-control-badge", EntityControlBadge);

window.customBadges = window.customBadges || [];
if (!window.customBadges.some((c) => c.type === "entity-control-badge")) {
  window.customBadges.push({
    type: "entity-control-badge",
    name: "Entity Control Badge",
    description: "A small pill with an icon and a line of text. The text, icon and icon colour can be templates.",
    preview: true,
    documentationURL: "https://github.com/wmandra/lovelace-entity-control-card",
  });
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "entity-control-card")) {
  window.customCards.push({
    type: "entity-control-card",
    name: "Entity Control Card",
    description: "One tile for lights, fans, switches, covers, thermostats, media players and scene selectors, chosen by the entity's domain.",
    preview: true,
    documentationURL: "https://github.com/wmandra/lovelace-entity-control-card",
  });
}

console.info(
  `%c ENTITY-CONTROL-CARD %c v${EC_VERSION} `,
  "color: white; background: #3b82f6; font-weight: 700;",
  "color: #3b82f6; background: white; font-weight: 700;"
);
