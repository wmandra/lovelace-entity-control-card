/*
 * Entity Control Card for Home Assistant
 *
 * One tile for lights, fans, switches and covers. The behavior follows the
 * entity's domain (override with control_type): a dimmable light is a slider,
 * a fan or switch is a toggle with an animated icon, a cover is a slider with
 * an end strip for full open and full close. Hold can do nothing, open a
 * popup or the stock more-info dialog.
 *
 * https://github.com/wmandra/lovelace-entity-control-card
 */

const EC_VERSION = "0.1.0";

const EC_DEFAULTS = {
  control_type: "auto",
  show_icon: true,
  show_state: true,
  icon_animation: true,
  show_controls: true,
  height: "100px",
};

const EC_OFF = new Set(["off", "closed", "unavailable", "unknown", "idle", "standby"]);
const EC_DRAG_PX = 8;
const EC_HOLD_MS = 500;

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

function ecSliderSupported(domain, stateObj) {
  if (domain === "light") return ecDimmable(stateObj);
  if (domain === "cover") return ecHasPosition(stateObj);
  if (domain === "fan") return ecHasSpeed(stateObj);
  return false;
}

/* The mode for this entity: what the control does and whether the end strip shows. */
function ecResolve(config, stateObj) {
  const domain = ecDomain(config.entity);
  let kind = "toggle";
  const wanted = config.control_type || "auto";
  if (wanted === "slider") kind = ecSliderSupported(domain, stateObj) ? "slider" : "toggle";
  else if (wanted === "auto" && (domain === "light" || domain === "cover" || domain === "fan")) {
    kind = ecSliderSupported(domain, stateObj) ? "slider" : "toggle";
  }
  /* end_buttons is the old name of show_controls. */
  const shown = config.show_controls !== undefined ? config.show_controls : config.end_buttons;
  const strip = domain === "cover" && shown !== false && shown !== "false";
  return { domain, kind, strip };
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
  return stateObj.state === "on" ? 100 : 0;
}

function ecIsOn(domain, stateObj) {
  const s = stateObj.state;
  if (domain === "cover") return s === "open" || s === "opening" || s === "closing";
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
};

/* ---------- the card ---------- */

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
  }

  static getConfigElement() {
    return document.createElement("entity-control-card-editor");
  }

  static getStubConfig(hass) {
    const id = hass && Object.keys(hass.states).find((e) => e.startsWith("light."));
    return { entity: id || "light.example" };
  }

  setConfig(config) {
    if (!config || typeof config !== "object" || !config.entity || typeof config.entity !== "string") {
      throw new Error("Define an 'entity'");
    }
    if (!["auto", "toggle", "slider", undefined].includes(config.control_type)) {
      throw new Error("'control_type' must be auto, toggle or slider");
    }
    this._config = { ...config };
    this._built = false;
    if (this._hass) this._build();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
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

  _stateObj() {
    return this._hass && this._hass.states && this._hass.states[this._config.entity];
  }

  _build() {
    const stateObj = this._stateObj();
    const cfg = this._config;
    if (!stateObj) {
      this.shadowRoot.innerHTML = `<style>.missing{padding:12px;color:var(--error-color,#db4437);font-size:13px}</style><div class="missing">Entity not found: ${cfg.entity}</div>`;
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
          background: var(--entity-control-card-background, rgba(255,255,255,0.1));
          -webkit-backdrop-filter: var(--entity-control-card-backdrop-filter, blur(15px) saturate(120%));
          backdrop-filter: var(--entity-control-card-backdrop-filter, blur(15px) saturate(120%));
          border-radius: var(--entity-control-card-radius, var(--ha-card-border-radius, 12px));
          color: var(--entity-control-card-text-color, var(--primary-text-color));
          transition: background var(--entity-control-card-transition, 0.9s) ease; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent;
        }
        ha-card.on { background: var(--entity-control-card-background-on, rgba(255,255,255,0.22)); }
        ha-card.unavailable { opacity: 0.5; }
        .tile { position: relative; flex: 1 1 auto; min-width: 0; display: flex; align-items: center; cursor: pointer; outline: none; touch-action: manipulation; }
        .tile.slider { touch-action: pan-y; }
        .tile:focus-visible { box-shadow: inset 0 0 0 2px var(--primary-color); }
        .fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: var(--fill-color); opacity: var(--entity-control-card-fill-opacity, 0.55); transition: width var(--entity-control-card-transition, 0.9s) ease, opacity var(--entity-control-card-transition, 0.9s) ease; pointer-events: none; }
        .fill.off { opacity: 0; }
        .dragging .fill { transition: none; }
        .dragging.stepped .fill { transition: width 0.25s ease; }
        .content { position: relative; display: flex; align-items: center; gap: 12px; padding: 0 16px; min-width: 0; pointer-events: none; }
        .icon { flex: none; --mdc-icon-size: 32px; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; color: var(--icon-color, currentColor); transition: color var(--entity-control-card-transition, 0.9s) ease; }
        .icon.spin ha-state-icon, .icon.spin ha-icon { animation: ec-spin var(--ec-spin, 0.667s) linear infinite; }
        @keyframes ec-spin { to { transform: rotate(360deg); } }
        .text { min-width: 0; display: flex; flex-direction: column; }
        .name { font-weight: 500; font-size: var(--entity-control-card-name-size, 15px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .state { font-size: var(--entity-control-card-state-size, 13px); opacity: 0.75; }
        .strip { flex: none; width: 25%; min-width: 48px; display: flex; flex-direction: column; border-left: 1px solid rgba(255,255,255,0.12); }
        .strip button { flex: 1; appearance: none; -webkit-appearance: none; background: none; border: 0; color: inherit; cursor: pointer; display: flex; align-items: center; justify-content: center; --mdc-icon-size: 24px; padding: 0; }
        .strip button + button { border-top: 1px solid rgba(255,255,255,0.12); }
        .strip button:active { background: rgba(255,255,255,0.12); }
      </style>
      <ha-card>
        <div class="tile ${m.kind}" role="${m.kind === "slider" ? "slider" : "button"}" tabindex="0">
          ${m.kind === "slider" ? '<div class="fill"></div>' : ""}
          <div class="content">
            <div class="icon"></div>
            <div class="text"><div class="name"></div><div class="state"></div></div>
          </div>
        </div>
        ${m.strip ? '<div class="strip"><button type="button" class="up" aria-label="Open"><ha-icon icon="mdi:arrow-up"></ha-icon></button><button type="button" class="down" aria-label="Close"><ha-icon icon="mdi:arrow-down"></ha-icon></button></div>' : ""}
      </ha-card>`;
    const root = this.shadowRoot;
    this._card = root.querySelector("ha-card");
    this._tile = root.querySelector(".tile");
    this._fill = root.querySelector(".fill");
    this._iconEl = root.querySelector(".icon");
    this._nameEl = root.querySelector(".name");
    this._stateEl = root.querySelector(".state");
    this._bindTile();
    if (m.strip) {
      root.querySelector(".up").addEventListener("click", () => this._call("cover", "open_cover"));
      root.querySelector(".down").addEventListener("click", () => this._call("cover", "close_cover"));
    }
    this._iconEl.hidden = cfg.show_icon === false;
    this._stateEl.hidden = cfg.show_state === false;
    this._icon = null;
    this._update();
  }

  /* ----- keeping the display current ----- */

  _update() {
    const stateObj = this._stateObj();
    if (!stateObj || !this._built) return;
    const cfg = this._config;
    const m = this._mode;
    const on = ecIsOn(m.domain, stateObj);
    const unavailable = stateObj.state === "unavailable";
    this._card.classList.toggle("on", on && m.kind !== "slider");
    this._card.classList.toggle("unavailable", unavailable);

    const value = this._preview !== null ? this._preview : ecValue(m.domain, stateObj);
    if (m.kind === "slider") {
      this._fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
      this._fill.classList.toggle("off", value <= 0);
      this._tile.setAttribute("aria-valuenow", String(Math.round(value)));
    }
    const own = cfg.color || ecEntityColor(stateObj);
    const color = own || ecStateColor(m.domain, stateObj, true, "var(--primary-color)");
    const iconColor = on ? color : ecStateColor(m.domain, stateObj, false, "currentColor");
    this._card.style.setProperty("--fill-color", color);
    this._card.style.setProperty("--icon-color", iconColor);

    this._nameEl.textContent = cfg.name === "" ? "" : ecName(cfg, this._hass, stateObj);
    this._stateEl.textContent = this._stateText(stateObj, value, on);

    if (cfg.show_icon !== false) this._renderIcon(stateObj);
    const spin = cfg.icon_animation !== undefined ? cfg.icon_animation : cfg.animate; /* animate is the old name */
    const animate = m.domain === "fan" && spin !== false && stateObj.state === "on";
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
    if (m.domain === "light" && on && m.kind === "slider") return `${Math.round(value)}%`;
    if (m.domain === "fan" && on && stateObj.attributes.percentage != null) return `${Math.round(stateObj.attributes.percentage)}%`;
    if (m.domain === "cover" && m.kind === "slider" && stateObj.attributes.current_position != null) return `${base} · ${Math.round(value)}%`;
    return base;
  }

  _renderIcon(stateObj) {
    const cfg = this._config;
    const key = cfg.icon || (stateObj.attributes && stateObj.attributes.icon) || "";
    if (!this._icon) {
      if (!cfg.icon && customElements.get("ha-state-icon")) {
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
      this._icon.setAttribute("icon", key || EC_ICONS[this._mode.domain] || "mdi:flash");
    }
  }

  /* ----- actions ----- */

  _call(domain, service, data) {
    this._hass.callService(domain, service, { entity_id: this._config.entity, ...(data || {}) });
  }

  _toggle() {
    const d = this._mode.domain;
    if (d === "cover") this._call("cover", "toggle");
    else this._call("homeassistant", "toggle");
  }

  _commit(pct) {
    const d = this._mode.domain;
    const v = Math.round(pct);
    if (d === "light") {
      if (v <= 0) this._call("light", "turn_off");
      else this._call("light", "turn_on", { brightness_pct: v });
    } else if (d === "cover") this._call("cover", "set_cover_position", { position: v });
    else if (d === "fan") {
      if (v <= 0) this._call("fan", "turn_off");
      else this._call("fan", "set_percentage", { percentage: v });
    }
    this._preview = v;
    clearTimeout(this._previewTimer);
    /* Keep showing the chosen value until the state catches up (or a short while). */
    this._previewTimer = setTimeout(() => {
      this._preview = null;
      this._update();
    }, 1500);
  }

  _action(which) {
    const cfg = this._config;
    const action = which === "tap" ? cfg.tap_action || { action: "toggle" } : cfg.hold_action || { action: "none" };
    const name = action.action || "none";
    if (name === "none") return;
    if (name === "toggle" && which === "tap") {
      this._toggle();
      return;
    }
    this.dispatchEvent(
      new CustomEvent("hass-action", {
        bubbles: true,
        composed: true,
        detail: { config: { entity: cfg.entity, tap_action: cfg.tap_action, hold_action: cfg.hold_action }, action: which },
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
    this._g = { x: e.clientX, y: e.clientY, dragging: false, hold: false, moved: false, id: e.pointerId };
    clearTimeout(this._holdTimer);
    const hold = this._config.hold_action;
    if (hold && hold.action && hold.action !== "none") {
      this._holdTimer = setTimeout(() => {
        if (this._g && !this._g.moved) {
          this._g.hold = true;
          this._action("hold");
        }
      }, EC_HOLD_MS);
    }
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
      this._commit(this._valueAt(e.clientX));
      return;
    }
    if (!g.moved && !g.hold) this._action("tap");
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

  _valueAt(clientX) {
    const rect = this._tile.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    return ecSnap(this._mode.domain, this._stateObj(), pct);
  }

  _key(e) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      this._action("tap");
    } else if (this._mode.kind === "slider" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const stateObj = this._stateObj();
      const now = this._preview !== null ? this._preview : ecValue(this._mode.domain, stateObj);
      const step = this._mode.domain === "fan" ? ecStep("fan", stateObj) : 5;
      const next = ecSnap(this._mode.domain, stateObj, now + (e.key === "ArrowRight" ? step : -step));
      this._commit(next);
      this._update();
    }
  }
}

if (!customElements.get("entity-control-card")) customElements.define("entity-control-card", EntityControlCard);

/* ---------- editor ---------- */

const EC_LABELS = {
  entity: "Entity",
  name: "Name",
  icon: "Icon",
  control_type: "Control type",
  show_icon: "Show icon",
  show_state: "Show state",
  icon_animation: "Spin the icon while on",
  show_controls: "Show the open and close buttons",
  height: "Height",
  color: "Color",
  tap_action: "Tap action",
  hold_action: "Hold action",
};

const EC_HELPERS = {
  icon_animation: "Fan only.",
  show_controls: "Cover only. The strip at the end with full open and full close.",
  control_type: "Auto picks a slider for dimmable lights, covers with position and fans with speed, a toggle for everything else. A slider needs that support, otherwise the card stays a toggle.",
  height: "A number (pixels) or any CSS length.",
  color: "Any CSS color. Defaults to the light's own color or the theme's active color.",
  hold_action: "Default: none. Use More info for the stock dialog, or Fire DOM event for a Browser Mod popup.",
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
  }

  _domain() {
    return ecDomain(this._config.entity);
  }

  _schema(data) {
    const d = this._domain();
    const features = [
      { name: "show_icon", selector: { boolean: {} } },
      { name: "show_state", selector: { boolean: {} } },
    ];
    if (d === "fan") features.push({ name: "icon_animation", selector: { boolean: {} } });
    if (d === "cover") features.push({ name: "show_controls", selector: { boolean: {} } });
    /* Nameless expandable groups write their fields straight into the top-level data. */
    return [
      { name: "entity", required: true, selector: { entity: { domain: ["light", "fan", "switch", "cover", "input_boolean"] } } },
      { name: "name", selector: { entity_name: {} }, context: { entity: "entity" } },
      { name: "icon", selector: { icon: {} }, context: { icon_entity: "entity" } },
      {
        name: "control_type",
        selector: {
          select: {
            mode: "dropdown",
            options: [
              { value: "auto", label: "Auto" },
              { value: "toggle", label: "Toggle" },
              { value: "slider", label: "Slider" },
            ],
          },
        },
      },
      { type: "expandable", title: "Features", icon: "mdi:tune-variant", schema: features },
      {
        type: "expandable",
        title: "Appearance",
        icon: "mdi:palette-outline",
        schema: [
          { name: "height", selector: { text: {} } },
          { name: "color", selector: { text: {} } },
        ],
      },
      {
        type: "expandable",
        title: "Interactions",
        icon: "mdi:gesture-tap",
        schema: [
          { name: "tap_action", selector: { ui_action: {} } },
          { name: "hold_action", selector: { ui_action: {} } },
        ],
      },
    ];
  }

  _build() {
    this._built = true;
    this.shadowRoot.innerHTML = "<ha-form></ha-form>";
    this._form = this.shadowRoot.querySelector("ha-form");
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
    /* Old names: animate -> icon_animation, end_buttons -> show_controls. */
    if (this._config.icon_animation === undefined && this._config.animate !== undefined) data.icon_animation = this._config.animate;
    if (this._config.show_controls === undefined && this._config.end_buttons !== undefined) {
      data.show_controls = this._config.end_buttons !== false && this._config.end_buttons !== "false";
    }
    delete data.animate;
    delete data.end_buttons;
    if (!data.hold_action) data.hold_action = { action: "none" };
    if (!data.tap_action) data.tap_action = { action: "toggle" };
    this._form.data = data;
    this._form.schema = this._schema(data);
  }

  _changed(ev) {
    ev.stopPropagation();
    const value = ev.detail && ev.detail.value;
    if (!value) return;
    const out = { type: this._config.type || "custom:entity-control-card" };
    for (const [key, v] of Object.entries(value)) {
      if (v === undefined || v === null || v === "") continue;
      if (key === "animate" || key === "end_buttons") continue;
      if (EC_DEFAULTS[key] !== undefined && v === EC_DEFAULTS[key]) continue;
      if (key === "tap_action" && v && v.action === "toggle" && Object.keys(v).length === 1) continue;
      if (key === "hold_action" && v && v.action === "none" && Object.keys(v).length === 1) continue;
      out[key] = v;
    }
    this._config = out;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: out }, bubbles: true, composed: true }));
    this._refresh();
  }
}

if (!customElements.get("entity-control-card-editor")) customElements.define("entity-control-card-editor", EntityControlCardEditor);

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "entity-control-card")) {
  window.customCards.push({
    type: "entity-control-card",
    name: "Entity Control Card",
    description: "One tile for lights, fans, switches and covers: slider, toggle or cover strip, chosen by the entity's domain.",
    documentationURL: "https://github.com/wmandra/lovelace-entity-control-card",
  });
}

console.info(
  `%c ENTITY-CONTROL-CARD %c v${EC_VERSION} `,
  "color: white; background: #3b82f6; font-weight: 700;",
  "color: #3b82f6; background: white; font-weight: 700;"
);
