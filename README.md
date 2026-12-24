# Entity Control Card

[![CI](https://github.com/wmandra/lovelace-entity-control-card/actions/workflows/ci.yml/badge.svg)](https://github.com/wmandra/lovelace-entity-control-card/actions/workflows/ci.yml)

One tile for lights, fans, switches and covers. The behavior follows the entity's domain, so one card replaces a mix of slider, button and cover cards.

| Entity | `control_type: auto` |
| --- | --- |
| Dimmable light | Slider: drag to dim, tap to toggle. Fill uses the light's own color when it has one. |
| Light that only switches on and off | Toggle |
| Fan with speed control | Slider that snaps to the fan's `percentage_step` (25 gives four speeds); drag to zero turns it off. The icon spins while on, faster at a higher speed. |
| Fan without speed control | Toggle with the same spinning icon |
| Switch, input_boolean | Toggle |
| Cover with position | Slider plus an end strip (about a quarter of the width) with full open and full close buttons stacked vertically. |
| Cover without position | Toggle plus the end strip |

Everything is drawn inside the card (frosted background through `backdrop-filter`), so it does not depend on card-mod reaching into another card's internals.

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
| `entity` | required | `light`, `fan`, `switch`, `cover` or `input_boolean`. |
| `name` | friendly name | Text, or a composable name: a list of parts in any order (`area`, `floor`, `device`, `entity`, `text` with `text:`), joined with spaces, as in the fan button card and Mushroom. `""` shows no name. The editor uses the Home Assistant name selector. |
| `icon` | entity icon | Any icon. |
| `control_type` | `auto` | `auto`, `toggle` or `slider`. A slider needs support: dimming for a light, position for a cover, speed (`SET_SPEED`) for a fan. Without it the card quietly becomes a toggle. |
| `show_icon`, `show_state` | `true` | |
| `icon_animation` | `true` | Fan only. Spin the icon while on. |
| `show_controls` | `true` | Cover only. `false` hides the end strip with full open and full close. |
| `height` | `100px` | A number (pixels) or any CSS length. |
| `color` | theme | Fill and icon color when on, any CSS color. Without it the card uses the light's own color; a light with no color of its own (brightness only, or on/off) is white (`--entity-control-card-light-color` changes that); other entities use the theme's state colors (`--state-{domain}-{device_class}-{state}-color`, `--state-{domain}-{state}-color`, `--state-{domain}-active-color`, `--state-active-color`; inactive for off), so a theme change applies everywhere. |
| `tap_action` | `toggle` | `toggle`, `none`, or any Home Assistant action. |
| `hold_action` | `none` | `none`, `more-info` (the stock dialog), or any action. For a Browser Mod popup use `fire-dom-event`. Hold takes half a second and is not also a tap. |

Hue scene group lights: keep them out of popups (changing them directly knocks scene helpers out of sync). With `hold_action: none`, which is the default, nothing opens.

## Gestures

- **Tap** runs `tap_action`. **Hold** runs `hold_action`.
- On a slider, a horizontal drag sets the value. The service is called when you let go, and the tile shows the chosen value meanwhile. A vertical drag still scrolls the page.
- Keyboard: Enter or Space taps, left and right arrows change a slider by 5.
- Inside a horizontal scroller, use [`gesture: edges`](https://github.com/wmandra/lovelace-horizontal-scroller-card) so dragging a slider does not scroll the row. Unverified: sliders in a row with `gesture: anywhere`.

## Styling

CSS variables (card-mod or a theme): `--entity-control-card-light-color` (the fill of a light without a color of its own, default white), `--entity-control-card-background`, `--entity-control-card-background-on`, `--entity-control-card-backdrop-filter`, `--entity-control-card-radius`, `--entity-control-card-text-color`, `--entity-control-card-fill-opacity`, `--entity-control-card-transition` (animation time, default 0.9s), `--entity-control-card-font-family`, `--entity-control-card-name-size`, `--entity-control-card-state-size`.

## Not built

A built-in popup (use Browser Mod or the stock dialog), a color picker, stop for covers, double tap, climate and media entities.

## Development

`python tests/run_tests.py` runs the browser tests (Playwright, Chromium) against `tests/harness.html`, which stubs the Home Assistant pieces. Set `CHROME_PATH` to use an installed Chrome. Not tested: real Home Assistant, Safari, touch input.

## License

MIT
