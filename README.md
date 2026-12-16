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

## Wall panel

Edit **Wall Panel** (`/wall-panel/home`) in Home Assistant as an admin. The live UI is authoritative. `dashboards/wall-panel.yaml` is a reviewed layout snapshot, not auto-synced. Before changes compare its expanded YAML with the `lovelace/config` WebSocket result for `url_path: wall-panel`. Never overwrite newer edits. For a fresh install, create a dashboard with URL `wall-panel` and import the expanded layout in the raw configuration editor.

- **Home / Family Room:** hourly Pirate Weather, room controls and music at left; daily highlights above Calendar Card Pro's three-day family agenda and reminders; Canvas Studio across all three columns below. The read-only preview uses the remaining height (144px minimum, then scroll). Tap to edit full screen; Done or Escape returns to the same drawing. Canvas uses the `canvas_studio` sync channel, not the original board sensor. Done is not a durable save: archive important drawings with Save + New before refreshing. Requires `calendar-card-pro`, `whiteboard-canvas-card` (tested with 1.3.0) and `card-mod`.
- **Eight other rooms:** separate Today, Home and room columns, including the original collection tile and `custom:wall-whiteboard`. Tap the board to type or draw, then Save. These rooms share `sensor.wall_panel_board` and fall back to the old note until first save. Abrupt power loss can lose recent edits.
- **Navigation:** tap a room heading to switch rooms, hold music for the named player, or hold Lights for whole-home lighting. The four subviews are `rooms`, `room`, `lights` and `security`.

Home keeps the native `custom:whiteboard-canvas-card` and its visual editor. `hide_header` alone does not disable drawing. The preview module enhances the `canvas_studio` channel only on `/wall-panel` and `/wall-panel/home`. It uses Canvas Studio 1.3's render method and shadow DOM; retest when upgrading. Removing the module returns the normal editable card.

To change the Today icons, edit the **Markdown** card above Calendar Card Pro → **Show code editor**. In `content`, replace `delete` and `recycle` without the `mdi:` prefix; keep `trash` and `recycling` as sensor keys. Use full IDs for `mdi:arrow-right` and `mdi:car`. If changing recycling, also update `ha-icon[icon="mdi:recycle"]` in `card_mod` to keep the green tint.

`packages/wall_day.yaml` uses Waste Collection Schedule's static sources (Baltimore City 311 verified Tuesday trash, Thursday recycling). The arrow means tomorrow; bare means today. The city lookup has no exception feed. Add announced changes to the affected source's `excludes` and `dates` lists, then check configuration and schedule a restart.

`binary_sensor.wall_commitments` refreshes at startup, every 15 minutes and on source changes. It matches whole first names in Family/Miles calendar titles and notes and incomplete reminders due today. Miles's calendar also counts for Miles. HA photos fall back to initials. The car icon skips empty, virtual and home locations. Exact zone names and latitude,longitude pairs use `home_radius_mi` (0.25; HA configured in miles). Other places, including unmatched street addresses, imply travel. No geocoding or appointment text in sensor attributes.

Run `CANVAS_JS=/path/to/whiteboard-canvas-card.js node --test dashboards/wall-panel.test.cjs` with Ruby, TypeScript, Playwright and Chromium available. To exercise HA in a temporary directory, pass a JSON array of the package and dashboard YAML strings on stdin to `dashboards/test_wall_day.py` in the HA container with WCS installed. Build with `tsc --strict --target ES2022 --outDir /tmp/wall-build dashboards/wall-*.ts`. Deploy generated JS to `/config/hass/www/` (never Git), not note data. The original `wall-whiteboard.js` uses `extra_module_url`; register `/local/wall-canvas.js?v=2` as a dashboard JavaScript module. Bump resource versions on upgrades.

## Validation baseline

`hass check` currently exits 0, but disables five legacy items with missing device IDs: **Open Gate**, **Close Gate**, **Auto Open Garage**, **Auto Close Garage**, and **Unlock Front Door**. Treat this as an existing baseline and report it during validation; do not silently change it during unrelated work.
