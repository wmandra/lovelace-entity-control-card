# Entity control card and badge: theme variables

Set these in a theme (under the theme's name in `themes.yaml`) or with card-mod. Each one falls back to the default shown, so by default the card looks like any other card of your theme and you only set what you want to change. Lengths are any CSS length; colors are any CSS color. The badge (`custom:entity-control-badge`) has its own four variables at the end.

## Tile surface

| Variable | Default | What it does |
| --- | --- | --- |
| `--entity-control-card-background` | `--ha-card-background`, then `--card-background-color` | Background of the tile. |
| `--entity-control-card-backdrop-filter` | `--ha-card-backdrop-filter`, else none | Backdrop blur of the tile. |
| `--entity-control-card-border` | `--ha-card-border-width` with `--ha-card-border-color` | The whole border of the tile (for example `1px solid rgba(255,255,255,0.5)`). |
| `--entity-control-card-box-shadow` | `--ha-card-box-shadow`, else none | Shadow of the tile. |
| `--entity-control-card-radius` | `--ha-card-border-radius`, else `12px` | Corner radius of the tile. |

## Text

| Variable | Default | What it does |
| --- | --- | --- |
| `--entity-control-card-font-family` | `inherit` | Font of all text in the card. |
| `--entity-control-card-text-color` | `--primary-text-color` | Text color of the tile and of a popup. |
| `--entity-control-card-secondary-text-color` | the text color at 75% | Color of the state line under the name. |
| `--entity-control-card-name-size` | `15px` | Font size of the name. |
| `--entity-control-card-state-size` | `13px` | Font size of the state line. |
| `--entity-control-card-climate-name-size` | `14px` | Font size of the name on a thermostat tile. |
| `--entity-control-card-temperature-size` | `30px` | Font size of the big temperature on a thermostat tile. |

## Fill, motion and touch feedback

| Variable | Default | What it does |
| --- | --- | --- |
| `--entity-control-card-fill-opacity` | `0.55` | Opacity of the colored fill that shows a slider's level or a tile that is on. |
| `--entity-control-card-fill-transition` | `--entity-control-card-transition`, else `500ms` | How long the fill takes to move. |
| `--entity-control-card-color-transition` | `--entity-control-card-transition`, else `200ms` | How long the tile background and the icon color take to change. |
| `--entity-control-card-transition` | `200ms` (fill `500ms`) | The old single animation time. Used for the fill and the colors when the two variables above are not set. |
| `--entity-control-card-tap-delay` | `0s` | Wait before a tile that is on fills after a tap. |
| `--entity-control-card-ripple-color` | `#fff` | Color of the ripple that runs from a tap to the edges of the tile. |
| `--entity-control-card-hover-color` | the text color | Color of the tint under a mouse pointer. It never shows on a touch screen. |
| `--entity-control-card-hover-opacity` | `0.08` | Strength of the tint under a mouse pointer. |
| `--entity-control-card-haptic` | on | `false` (also `0` or `off`) turns off the haptic tick on a phone for every card and badge. The `haptic` option on one card or badge wins over this variable. |

## End strip (cover, thermostat and media buttons)

| Variable | Default | What it does |
| --- | --- | --- |
| `--entity-control-card-strip-active` | `rgba(255, 255, 255, 0.2)` | Background of the highlighted button in the strip, such as the active thermostat mode or a fully open cover. |

## Option list (select and scene tiles)

| Variable | Default | What it does |
| --- | --- | --- |
| `--entity-control-card-menu-background` | `--card-background-color` | Background of the list. |
| `--entity-control-card-menu-backdrop-filter` | `--ha-card-backdrop-filter` | Backdrop blur of the list. |
| `--entity-control-card-menu-border` | `1px solid var(--ha-color-border-neutral-quiet)` | Whole border of the list. |
| `--entity-control-card-menu-visible-rows` | `5` | How many rows a menu shows before it scrolls. Accepts fractions (`4.5` shows a half row as a hint to scroll). A menu with fewer options is shorter, and a menu with little room on screen is shorter still. |
| `--entity-control-card-menu-radius` | `--ha-border-radius-md` | Corner radius of the list. |
| `--entity-control-card-menu-box-shadow` | `--ha-box-shadow-m` | Shadow of the list. |
| `--entity-control-card-menu-text-color` | `--ha-color-on-neutral-normal` | Text color of the list. |
| `--entity-control-card-menu-item-hover-background` | `--ha-color-fill-neutral-quiet-hover` | Background of the item under the pointer or with keyboard focus. |
| `--entity-control-card-menu-item-selected-background` | `--ha-color-fill-primary-quiet-resting` | Background of the selected item. |
| `--entity-control-card-menu-item-selected-text-color` | `--primary-color` | Text color of the selected item. |

## Popup layout (`layout: popup`)

| Variable | Default | What it does |
| --- | --- | --- |
| `--entity-control-card-popup-background` | `transparent` | Background of the popup body. |
| `--entity-control-card-popup-track-background` | the text color at 14% | Background of the slider track, the step row and the bar. |
| `--entity-control-card-popup-track-radius` | `24px` | Corner radius of the slider track. |
| `--entity-control-card-popup-hover-background` | the text color at 16% (steps 12%) | Background of a button or step under the pointer. |
| `--entity-control-card-popup-pressed-background` | the text color at 28% | Background of a button while pressed. |
| `--entity-control-card-popup-selected-background` | the entity's fill color, then `--primary-color` | Background of a selected button. |
| `--entity-control-card-popup-selected-text-color` | `#fff` | Text color of a selected button. |
| `--entity-control-card-popup-selected-text` | `#fff` | Text color of the selected step in a step row. |
| `--entity-control-card-popup-camera-radius` | `12px` | Corner radius of the camera picture. |

## Badge (`custom:entity-control-badge`)

| Variable | Default | What it does |
| --- | --- | --- |
| `--entity-control-badge-background` | `--ha-card-background`, then `--card-background-color` | Background of the badge pill. `transparent: true` on the badge still removes it. |
| `--entity-control-badge-border` | `--ha-card-border-width`, style and color | The whole border of the badge. |
| `--entity-control-badge-box-shadow` | `--ha-card-box-shadow`, else none | Shadow of the badge. |
| `--entity-control-badge-backdrop-filter` | `--ha-card-backdrop-filter`, else none | Backdrop blur of the badge. |

The badge's size and shape come from Home Assistant's own badge variables: `--ha-badge-size` (default `36px`) and `--ha-badge-border-radius`.

A Browser Mod popup lives outside the view, so a per-view theme does not reach it. Set what you need in the popup's `popup_styles`.

[Back to the README](README.md)
