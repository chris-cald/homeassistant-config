# Home Assistant configuration

Reviewed source for `/config/hass` on `ssh home`. The live host tree is not a safe Git deployment target: it is a historical dirty checkout, so never reset, clean, pull, or overwrite it. Copy only reviewed files and retain the prior version for rollback.

## Scope

Git contains declarative YAML, room packages, blueprints, and vendored themes. It intentionally excludes runtime state, `.storage`, installed custom components, frontend assets, databases, backups, and `secrets.yaml`; protect those with encrypted Home Assistant backups.

`secrets.example.yaml` names the required host-only values. Never commit actual secret values.

## Incremental change loop

1. Clarify the affected behavior and make one bounded source change.
2. Review `git diff`, validate syntax, commit, and push the exact change.
3. On `home`, preserve the changed live file, copy the reviewed replacement, then run:

   ```sh
   docker exec homeassistant hass --script check_config --config /config
   ```

4. Use the narrowest supported reload for the changed integration. A Home Assistant restart needs explicit maintenance approval.
5. Verify `http://127.0.0.1:8123/` and the changed entity or automation; restore the saved file if behavior differs.

## Helpers, entity settings and scenes

The UI owns `light.family_room_group` (Light Group: chandelier and sconces, any on, members visible) and `binary_sensor.sprinklers` (Template Binary Sensor: any of the 13 Rachio zone switches on). Keep the sprinkler helper read-only; a Switch Group could turn on all zones. The binary sensor state template is:

```jinja
{{ expand([
  'switch.back_oak_3', 'switch.behind_garage_4', 'switch.front_left_yard_8',
  'switch.front_right_yard_9', 'switch.garage_side_yard_3', 'switch.greenway_wall',
  'switch.left_side_yard_3', 'switch.left_triangle_yard_5', 'switch.northway_greenway_wall_7',
  'switch.northway_wall_4', 'switch.patio_yard_3', 'switch.playset_area_5',
  'switch.right_side_yard_9'
]) | selectattr('state', 'eq', 'on') | list | count > 0 }}
```

Use `light.second_floor` instead of the retired template light, and enable the Sun integration's `sensor.sun_solar_elevation` instead of recreating `sensor.solar_angle`. Use the live weather integration for outdoor temperature and `sensor.energy_usage` for power in watts; the old templates used an absent weather entity and an unexplained divisor, respectively. The unused test binary sensor depended on a missing input boolean. Keep `sensor.period_of_the_day` in `templates.yaml` for its dynamic icon, and the wall templates in their packages for their triggers and attributes.

Manage photos under People. The Master Suite and Third Floor Bathroom occupancy entities use just their device names in entity settings. `customize.yaml` retains the three other active occupancy labels (entity settings would prepend different device names), the two GPS accuracy overrides, and the legacy tracker customization (`device_tracker.lemur` has no registry entry). Edit scenes through the scene editor: the IDs in `scenes.yaml` are stable, and the Family Room and Kitchen scenes target the lights captured in the old scenes rather than the vanished groups.

## Wall panel

Edit **Wall Panel** (`/wall-panel/home`) in Home Assistant as an admin. The live UI is authoritative. `dashboards/wall-panel.yaml` is a reviewed layout snapshot, not auto-synced. Before changes compare its expanded YAML with the `lovelace/config` WebSocket result for `url_path: wall-panel`. Never overwrite newer edits. For a fresh install, create a dashboard with URL `wall-panel` and import the expanded layout in the raw configuration editor.

- **Home / Family Room:** daily badges in the header, three-day family agenda, reminders and hourly Pirate Weather at left, room controls and music at right. Canvas Studio fits the drawing into the remaining height (144px minimum, then scroll). Pinch and pan with two fingers in preview; pinch back to fit. Tap to edit full screen; Done or Escape returns to the same drawing. Canvas uses the `canvas_studio` sync channel, not the original board sensor. Done is not a durable save: archive important drawings with Save + New before refreshing. Requires `calendar-card-pro` and `whiteboard-canvas-card` (tested with 1.3.0).
- **Eight other rooms:** separate Today, Home and room columns, including the original collection tile and `custom:wall-whiteboard`. Tap the board to type or draw, then Save. These rooms share `sensor.wall_panel_board` and fall back to the old note until first save. Abrupt power loss can lose recent edits.
- **Navigation:** tap a room heading to switch rooms, hold music for the named player, or hold Lights for whole-home lighting. The four subviews are `rooms`, `room`, `lights` and `security`.

Home keeps the native `custom:whiteboard-canvas-card` and its visual editor. `hide_header` alone does not disable drawing. The preview module enhances the `canvas_studio` channel only on `/wall-panel` and `/wall-panel/home`. It uses Canvas Studio 1.3's render method and shadow DOM; retest when upgrading. Removing the module returns the normal editable card.

Edit icons directly on the native Home header badges. `sensor.wall_trash` and `sensor.wall_recycling` report days until pickup, each with separate badges for 0 and 1. `binary_sensor.wall_car_needed` and `binary_sensor.wall_<person>_today` reuse the same agenda lookup. Each person badge displays HA's own `person.*` entity. For a new household member, add a matching binary sensor and badge.

`packages/wall_day.yaml` uses Waste Collection Schedule's static sources (Baltimore City 311 verified Tuesday trash, Thursday recycling). The arrow means tomorrow; bare means today. The city lookup has no exception feed. Add announced changes to the affected source's `excludes` and `dates` lists, then check configuration and schedule a restart.

`binary_sensor.wall_commitments` refreshes at startup, template reload, every 15 minutes and on source changes. It matches whole first names in Family/Miles calendar titles and notes and incomplete reminders due today. Miles's calendar also counts for Miles. The car icon skips empty, virtual and home locations. Exact zone names and latitude,longitude pairs use `home_radius_mi` (0.25; HA configured in miles). Other places, including unmatched street addresses, imply travel. No geocoding or appointment text in sensor attributes.

Run `CANVAS_JS=/path/to/whiteboard-canvas-card.js node --test dashboards/wall-panel.test.cjs` with Ruby, TypeScript, Playwright and Chromium available. To exercise HA in a temporary directory, pass a JSON array of the package and dashboard YAML strings on stdin to `dashboards/test_wall_day.py` in the HA container with WCS installed. Build with `tsc --strict --target ES2022 --outDir /tmp/wall-build dashboards/wall-*.ts`. Deploy generated JS to `/config/hass/www/` (never Git), not note data. The original `wall-whiteboard.js` uses `extra_module_url`; register `/local/wall-canvas.js?v=3` as a dashboard JavaScript module. Bump resource versions on upgrades.

## Temporary CalDAV trial

`patches/caldav-2026.12.2.patch` is for the **built-in** integration in HA 2026.12.2 with `caldav==3.7.0a0`, not `/config`. Token-capable config-entry calendars check for changes every minute; idle checks skip full searches until hourly reconciliation. This increases request count. YAML and unsupported calendars retain the 15-minute interval. The wall badge schedule is unchanged.

The two patched Python files live only in the container's writable layer. Restarts keep them; container replacement removes them. To roll back, restore the saved `calendar.py` and `coordinator.py` under `/usr/src/homeassistant/homeassistant/components/caldav/`, check configuration and restart HA with maintenance approval. Do not reapply on upgrade without revalidation.

## Validation baseline

`hass check` currently exits 0, but disables five legacy items with missing device IDs: **Open Gate**, **Close Gate**, **Auto Open Garage**, **Auto Close Garage**, and **Unlock Front Door**. Treat this as an existing baseline and report it during validation; do not silently change it during unrelated work.
