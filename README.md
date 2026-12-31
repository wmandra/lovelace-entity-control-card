# Entity Control Card

[![CI](https://github.com/wmandra/lovelace-entity-control-card/actions/workflows/ci.yml/badge.svg)](https://github.com/wmandra/lovelace-entity-control-card/actions/workflows/ci.yml)

One tile for lights, fans, switches, covers, locks, thermostats, media players and scene selectors. The behavior follows the entity's domain, so one card replaces a mix of slider, button, cover and thermostat cards.

| Entity | `control_type: auto` |
| --- | --- |
| Dimmable light | Slider: drag to dim, tap to toggle. Fill uses the light's own color when it has one. |
| Light that only switches on and off | Toggle |
| Fan with speed control | Slider that snaps to the fan's `percentage_step` (25 gives four speeds); drag to zero turns it off. The icon spins while on, faster at a higher speed. |
| Fan without speed control | Toggle with the same spinning icon |
| Switch, input_boolean | Toggle |
| Cover with position | Slider plus an end strip (about a quarter of the width) with full open and full close buttons stacked vertically. |
| Cover without position | Toggle plus the end strip |
| Thermostat (`climate`) | Current temperature large, the action and setpoint under it ("Heating to 70°"). An end strip with the setpoint buttons, mode buttons or switch buttons (see `controls`). Tap opens the more-info dialog. |
| Media player | Title, artist and volume. Tap plays and pauses (or switches power). An end strip with volume + and -, or the whole tile as a volume slider (`control_type: slider`). |
| `input_select`, `select` | The current option with a chevron. Tap opens a list; picking an option selects it. The list opens upward when the tile is near the bottom of the screen and does not get clipped by a scroller. |

A tile that is on is filled with its color across the whole tile (a dimmer fills to its level, every other tile fades its fill in and out), for every kind of tile except the option list. The color is the light's own color, then the theme's state color, or `color`.

A tap also sends a quick white ripple out from the spot you touched to the edges of the tile, and the fill follows (after `--entity-control-card-tap-delay`, default 0). A press held for half a second (Home Assistant's own hold time) also ripples when the hold is reached, even with no `hold_action`, and is not then also a tap. The ripple is skipped for drags on a slider and when the device asks for reduced motion. Its color is `--entity-control-card-ripple-color` (default white).

Everything is drawn inside the card (frosted background through `backdrop-filter`), so it does not depend on card-mod reaching into another card's internals.

## Motion and reduced motion

Timing follows Material 3: the fill takes 500ms (the width with the emphasized-decelerate curve, its opacity with the standard curve) and the card background and icon color 200ms. When the device asks for reduced motion (`prefers-reduced-motion: reduce`) every transition is instant (the end state is the same), the fan icon does not spin, and the ripple is skipped.

## Install

Copy `lovelace-entity-control-card.js` to `config/www/` and add it as a JavaScript module resource (`/local/lovelace-entity-control-card.js`), or add this repository to HACS as a custom repository in the dashboard category.

## Example

```yaml
type: custom:entity-control-card
entity: light.living_room_lights
name: Living Room
hold_action:
  action: more-info
```

## Options

| Option | Default | Description |
| --- | --- | --- |
| `entity` | required | `light`, `fan`, `switch`, `cover`, `input_boolean`, `climate`, `media_player`, `input_select` or `select`. |
| `name` | friendly name | Text, or a composable name: a list of parts in any order (`area`, `floor`, `device`, `entity`, `text` with `text:`), joined with spaces, as in the fan button card and Mushroom. `""` shows no name. The editor uses the Home Assistant name selector. |
| `icon` | entity icon | Any icon, or `none` to hide it. |
| `secondary` | `auto` | The second line: `auto` (the state, or for a thermostat the action and setpoint), `none`, or any text. `show_state: false` still works and means `none`. |
| `control_type` | `auto` | `auto`, `toggle`, `slider` or `none`. A slider needs support: dimming for a light, position for a cover, speed (`SET_SPEED`) for a fan. Without it the card quietly becomes a toggle. `none` makes the tile only run its actions (see below). |
| `show_icon`, `show_state` | `true` | |
| `haptic` | `true` | A light tick on a phone (the Home Assistant app) wherever the tile shows its ripple (tap, and the long press when it reaches the hold time), when a slider is released, and when a strip, list or cover button is pressed. The card sends Home Assistant's `haptic` event (type `selection`) on the window. Nothing happens where the device has no haptics, such as a desktop browser, or where the app's haptic setting is off. `false` turns it off for one card; to turn it off for every card, set `--entity-control-card-haptic: false` in the theme (the option on a card wins over the theme). Dragging a slider gives no ticks, only the release. |
| `invert_position` | `false` | Covers only. `true` flips the slider: the fill shows how closed the cover is (full means closed), dragging right closes it, and the percentage on the second line flips with it. Positions sent to Home Assistant are unchanged. |
| `disable_state_style` | `false` | When `true` the tile always looks inactive: no fill, plain icon color and no spinning, whatever the state. The second line still shows the real state. |
| `icon_animation` | `true` | Fan only. Spin the icon while on. |
| `state_entity` | none | An entity (and optionally one of its attributes) that every state display follows: on or off, the fill and icon color, and the second line. The name, icon and actions still come from `entity`. `state_entity: {entity: light.x}` or `{entity: light.x, attribute: brightness}`; a plain entity id also works. With an attribute the tile is on unless its value is off, 0, false, none or unknown, and the second line shows the value. The icon is the main entity's plain icon. A slider keeps its level from `entity`. Not used by thermostat tiles. A select tile (`input_select`, `select`) given a state entity gets a fill and looks on or off from that entity, while it still shows the selected option and its tap still opens the option list. With `control_type: none` the `entity` can be left out. |
| `show_controls` | `true` | Cover, thermostat and media player. `false` hides the end strip, and nothing from `controls` shows even when it is set. On a media player with `control_type: slider` it makes the tile a plain tile. |
| `controls` | by entity | Thermostat and media player. `none`, or a block: `type` and its options (below). Thermostat default `setpoint`, media player default `volume`. |
| `toggle_target` | `playback` | Media player. What a tap does: `playback` (play and pause) or `power` (`media_player.toggle`). |
| `height` | `100px` | A number (pixels) or any CSS length. In a popup it is the height of the tall control (default `300px`). |
| `layout` | `tile` | `tile` or `popup` (light, fan, cover and camera; see [Popup layout](#popup-layout)). `popup_mode: true` does the same. |
| `width` | `120px` | Popup only. Width of the tall control (a number or any CSS length). |
| `show_header` | `false` | Popup only. A header with a close button, the icon and the area above the name. |
| `show_area` | `true` | Popup header only. `false` hides the area line. |
| `show_colors`, `show_effects` | `true` | Popup, lights only. `false` hides the color swatches or the effect list. |
| `color` | theme | Fill and icon color when on, any CSS color. Without it the card uses the light's own color, then the theme's state colors (`--state-{domain}-{device_class}-{state}-color`, `--state-{domain}-{state}-color`, `--state-{domain}-active-color`, `--state-active-color`; inactive for off), so a theme change applies everywhere. |
| `tap_action` | `toggle` | `toggle`, `none`, or any Home Assistant action. |
| `hold_action` | `none` | `none`, `more-info` (the stock dialog), or any action. For a Browser Mod popup use `fire-dom-event`. Hold takes half a second and is not also a tap. |

Hue scene group lights: keep them out of popups (changing them directly knocks scene helpers out of sync). With `hold_action: none`, which is the default, nothing opens.

## Thermostat controls

```yaml
type: custom:entity-control-card
entity: climate.master_bedroom
name: Master Bedroom
controls:
  type: setpoint        # setpoint (default), modes, switches or none
  step: 1               # optional; defaults to the thermostat's target_temp_step
```

- `setpoint`: + and - buttons. Taps add up and one `climate.set_temperature` is sent when they stop. The value stops at the thermostat's `min_temp` and `max_temp`. A heat/cool range moves as a whole. The buttons do nothing while the thermostat is off.
- `modes`: one icon button per HVAC mode, the current mode highlighted. Without `modes:` every mode the thermostat supports is shown; with it, only the ones listed that the thermostat supports, in that order. More than three buttons are laid out in two columns. Quote `"off"` in YAML.
- `switches`: icon buttons for other entities, for example the shower heads. Each entry is an entity id or `{entity, icon, name}`; tapping toggles it and an on entity is highlighted.

```yaml
controls:
  type: modes
  modes: [heat, cool, "off"]
```

```yaml
controls:
  type: switches
  entities:
    - switch.master_shower_rain
    - entity: switch.master_shower_main
      icon: mdi:shower-head
      name: Main head
```

## Media player controls

```yaml
type: custom:entity-control-card
entity: media_player.theater
controls:
  type: volume          # volume (default) or none
  step: 5               # percent
toggle_target: power    # tap switches power instead of play and pause
```

`control_type: slider` makes the tile a volume slider instead (drag or arrow keys), without the strip.

## Gestures

- **Tap** runs `tap_action`. **Hold** runs `hold_action` when you release after the hold time (a ripple, and a haptic tick on a phone, mark that the hold time was reached). Running it on release means a popup it opens never receives the release.
- On a slider, a horizontal drag sets the value. The service is called when you let go, and the tile shows the chosen value meanwhile. A vertical drag still scrolls the page.
- Keyboard: Enter or Space taps, left and right arrows change a slider by 5.
- Inside a horizontal scroller, use [`gesture: edges`](https://github.com/wmandra/lovelace-horizontal-scroller-card) so dragging a slider does not scroll the row. Unverified: sliders in a row with `gesture: anywhere`.

## Styling

By default the tile looks like any other card: it uses the theme's `ha-card` variables (`--ha-card-background`, `--ha-card-backdrop-filter`, `--ha-card-border-radius`, `--ha-card-border-width`, `--ha-card-border-color`, `--ha-card-box-shadow`). Set any of the card's own variables to give tiles a different look from the other cards, for example a lighter glass in a theme.

CSS variables (card-mod or a theme): `--entity-control-card-background`, `--entity-control-card-backdrop-filter`, `--entity-control-card-border` (a whole border, for example `1px solid rgba(255,255,255,0.5)`), `--entity-control-card-box-shadow`, `--entity-control-card-radius`, `--entity-control-card-text-color`, `--entity-control-card-fill-opacity`, `--entity-control-card-fill-transition` (the fill, default 500ms), `--entity-control-card-color-transition` (the card background and the icon color, default 200ms), `--entity-control-card-transition` (the old single animation time; used for both when the two above are not set), `--entity-control-card-tap-delay` (wait before a tile that is on fills after a tap, default 0), `--entity-control-card-hover-color` and `--entity-control-card-hover-opacity` (the tint under a mouse pointer, default the text color at 0.08; it never shows on a touch screen), `--entity-control-card-secondary-text-color` (the state line; default is the text color at 75%), `--entity-control-card-font-family`, `--entity-control-card-name-size`, `--entity-control-card-state-size`. Also `--entity-control-card-temperature-size` (thermostat), `--entity-control-card-climate-name-size`, `--entity-control-card-strip-active` (highlighted strip button) the option list (select and scene tiles) uses `--entity-control-card-menu-background` (default `--card-background-color`), `-menu-backdrop-filter` (`--ha-card-backdrop-filter`), `-menu-border` (`1px solid var(--ha-color-border-neutral-quiet)`), `-menu-radius` (`--ha-border-radius-md`), `-menu-box-shadow` (`--ha-box-shadow-m`), `-menu-text-color` (`--ha-color-on-neutral-normal`), `-menu-item-hover-background` (`--ha-color-fill-neutral-quiet-hover`), `-menu-item-selected-background` (`--ha-color-fill-primary-quiet-resting`) and `-menu-item-selected-text-color` (`--primary-color`); the old `--entity-control-card-list-background` is gone, and `--entity-control-card-haptic` (`false` turns the haptic tick off, see `haptic`).

## Popup layout

`layout: popup` (or `popup_mode: true`) turns the card into the body of a more-info style dialog, for a [Browser Mod](https://github.com/thomasloven/hass-browser_mod) popup (`custom:popup-card`) or any dialog. It works for lights, fans, covers and cameras; other entities keep the normal tile.

```yaml
type: custom:popup-card
# no title: the card draws its own header (show_header: true below)
card:
  type: custom:entity-control-card
  entity: more_info.entityId
  layout: popup
  show_header: true
```

- **Camera**: HA's own live player with its controls on (play, mute, picture in picture, full screen), the same one the more-info dialog uses. There is no state text, only the optional header. `height` fixes the height of the player (the picture then fits inside it). `max_height` instead keeps the box at the picture's shape (16:9, or `aspect_ratio`, for example `4/3`) and stops it growing past that height: natural on a phone, capped on a tablet. Both take a number (pixels) or any CSS length, such as `min(72vh, 520px)`. Without them the player keeps its own shape. Set the Browser Mod popup `initial_style: wide`. HA loads the player on first use. If HA's player stays empty inside the popup (it needs HA's own connection context), the card uses HA's live camera card instead and turns on the browser's video controls on it. If neither works, the card says so.
- The state in big text with the time since it changed, then one tall control, then buttons. The card draws no background, so it sits on the dialog.
- **Light**: a brightness bar, power, and (only when the light supports them) a color wheel, a color temperature bar, color swatches and an effect list.
- **Fan**: a stepped control when the fan has up to 8 speed steps (`percentage_step`), otherwise a bar. Oscillate, direction and preset buttons show only when the fan supports them.
- **Cover**: a position bar (`invert_position` works), open, stop and close, 0, 25, 75 and 100 percent buttons, and a tilt bar when the cover has tilt.
- `show_header: true` draws the header: a close button, the icon (`show_icon: false` hides it, `icon` overrides it), and the area above the name (`show_area: false` hides the area). `name` works as on the tile: text, or a list of parts such as `- type: device`; without it the header shows the entity's own name. The close button closes the Browser Mod popup (it closes the dialog the card sits in). With it, leave the popup card's `title` unset so Browser Mod draws no header of its own.
- Without `show_header`, set `title: " "` on the popup card to keep Browser Mod's close button.
- It uses the theme's text color and `--primary-color`. Optional variables: `--entity-control-card-popup-hover-background`, `--entity-control-card-popup-pressed-background`, `--entity-control-card-popup-track-background`, `--entity-control-card-popup-selected-background`, `--entity-control-card-popup-selected-text-color`, `--entity-control-card-popup-background`.
- A Browser Mod popup lives outside the view, so a per-view theme does not reach it. Set what you need in the popup's `popup_styles`.

## Not built

Popups for thermostats and media players, double tap, thermostat fan mode and presets, media player source, mute and transport buttons, and per-option icons for the scene list. The scene list uses the browser's top layer (the Popover API); without it the list is a fixed-position box that an ancestor with a transform could clip.

## Development

`python tests/run_tests.py` runs the browser tests (Playwright, Chromium) against `tests/harness.html`, which stubs the Home Assistant pieces. Set `CHROME_PATH` to use an installed Chrome. Not tested: real Home Assistant, Safari, touch input.

## License

MIT

## Actions only: `control_type: none`

`control_type: none` makes a plain tile that never controls anything by itself: no slider, no end strip, no list, and the tap does nothing unless you set `tap_action`. The `entity` becomes optional.

- **Without an entity** the tile always looks inactive. The name, icon and second line come from `name`, `icon` and `secondary` (text). `tap_action` and `hold_action` run as configured (`navigate`, `perform-action`, `fire-dom-event` for a pop-in, `url`). `toggle` and `more-info` are ignored, since there is no entity.
- **With an entity** the tile still shows that entity's name, icon, color and state, but tapping does nothing unless you set an action.

```yaml
type: custom:entity-control-card
control_type: none
name: Water
icon: mdi:water
tap_action:
  action: fire-dom-event
  pop_in:
    show: water
```

## Templates

On `control_type: none` tiles and on media players, `name`, `icon` and `secondary` can be Home Assistant templates (any text with `{{` or `{%`). The tile updates live when the template's entities change; `entity` is available as a variable. The text is blank until the first result arrives, and a template that fails shows nothing. The icon template must give an icon name such as `mdi:water`. On a media player a templated `secondary` replaces the title, artist and volume line, exactly as plain `secondary` text does, and the volume buttons or slider are unaffected. On other tiles the text is shown as written.

```yaml
type: custom:entity-control-card
control_type: none
name: Water
icon: mdi:water
secondary: "{{ states('sensor.water_flow') }} gpm"
```

Edit templates in YAML: the visual editor's icon picker and name selector do not take template text. `icon: none` (no icon), `name: ""` (no name) and a switch button's own `icon` and `name` are also YAML only.

## One media button for several players

The simplest way is `players`, the same list and rules as `media-switcher-card`:

```yaml
type: custom:entity-control-card
entity: media_player.master_bedroom_alexa
name: Media
players:
  - entity: media_player.master_bedroom_appletv
    icon: mdi:apple
    when:
      state_not: "off"
  - entity: media_player.spotify_sysop
    icon: mdi:spotify
    when:
      state: playing
  - entity: media_player.master_bedroom_alexa
    icon: mdi:cast
```

The first player whose `when` rules match drives the tile, exactly as a media-player `state_entity` does (title, volume text, colors, buttons, tap and `more-info`). A player may also set its own `name` and `icon`. A player with no `icon` shows its own entity's icon (not the tile's `icon`); the tile's icon only applies when no player matches. A player with no `when` always matches, so put the fallback last; if nothing matches the tile is the main `entity` (or `state_entity`). A `when` is one rule or a list that must all match; a rule has `state` or `state_not` (a value or a list), optionally an `attribute` and an `entity` (default: the player itself). `players` needs a media player `entity`. The visual editor edits it in a Players panel (media player tiles only): a numbered tab per player, with a plus tab, move before and after, duplicate and delete, and the player's entity, name, icon and rules. A new player starts as the tile's own entity.

The template way, still supported:

On a media player tile, `state_entity` can name another media player, or be a template that returns one:

```yaml
type: custom:entity-control-card
entity: media_player.kitchen_speaker
name: Media
state_entity: >-
  {% if is_state('media_player.apple_tv', 'playing') %}media_player.apple_tv
  {% elif is_state('media_player.spotify', 'playing') %}media_player.spotify
  {% else %}media_player.kitchen_speaker{% endif %}
```

When it gives a media player that exists, that player drives the tile: the title, artist and volume text, the colors, the volume buttons or slider, and the default tap (play or pause) and `more-info`. The name and icon still come from `entity` (or your `name` and `icon`, which can be templates). If the template has no result yet, or returns something that is not an existing media player, the tile uses `entity`. An explicit `tap_action` or `hold_action` (`navigate`, `perform-action`, `fire-dom-event` for a pop-in) runs as configured. In the visual editor a templated state entity is a plain text field.

## Badge (`custom:entity-control-badge`)

A small pill for a view's badge row, from the same file (nothing more to install). The icon, its colour and the text each come from their own template, so you can drive them from one sensor or from three.

```yaml
badges:
  - type: custom:entity-control-badge
    state: "{{ states('sensor.weather_badge') }}"             # the text
    icon: "{{ state_attr('sensor.weather_badge', 'icon') }}"  # an icon name
    color: "{{ state_attr('sensor.weather_badge', 'color') }}" # the icon's colour
```

| Option | Default | Description |
| --- | --- | --- |
| `entity` | | Optional. Without `state` the badge shows this entity's state (as Home Assistant formats it) and, without `icon`, its icon. `entity` is also available inside templates. |
| `state` | the entity's state | The text. Plain text or a template; blank until the first result arrives. |
| `icon` | the entity's icon | An icon name such as `mdi:water`, or a template. No icon at all hides the icon. |
| `color` | the theme text colour | The icon's colour: a CSS colour or a template that gives one. An empty result goes back to the default. |
| `transparent` | `false` | `true` removes the pill's background. |
| `haptic` | `true` | A light tick on a phone (the Home Assistant app) when the badge runs a tap action, and when a long press reaches the hold time. Only a badge that has an action ticks. `false` turns it off for this badge; `--entity-control-card-haptic: false` in the theme turns it off for every card and badge (the option wins over the theme). |
| `tap_action` | `more-info` with an entity, otherwise `none` | Any Home Assistant action, including `navigate` and `fire-dom-event`. |
| `hold_action` | `none` | Same. A long press runs this and is not also a tap. |

It is a normal pill that follows the theme: `--ha-badge-size` (default 36px) and `--ha-badge-border-radius` size it, and the background, border, shadow and blur come from `--entity-control-badge-background`, `--entity-control-badge-border` (a full `border` value such as `1px solid #333`), `--entity-control-badge-box-shadow` and `--entity-control-badge-backdrop-filter`, each falling back to the matching `--ha-card-*` variable, so badges follow the cards unless the theme sets them. `visibility` rules work as for any badge. The badge appears in Home Assistant's badge picker, and its editor is the standard form with Appearance and Interactions groups (templates go in the text fields).
