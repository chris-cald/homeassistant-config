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

- **Home / Family Room:** hourly Pirate Weather, room controls and music at left; Calendar Card Pro with the three-day family agenda and reminders across two columns; Canvas Studio across all three columns below. Requires the `calendar-card-pro` and `whiteboard-canvas-card` frontend modules. Canvas uses the `canvas_studio` sync channel, not the original board sensor. Sync alone does not guarantee persistence.
- **Eight other rooms:** separate Today, Home and room columns, including the original collection tile and `custom:wall-whiteboard`. Tap the board to type or draw, then Save. These rooms share `sensor.wall_panel_board` and fall back to the old note until first save. Abrupt power loss can lose recent edits.
- **Navigation:** tap a room heading to switch rooms, hold music for the named player, or hold Lights for whole-home lighting. The four subviews are `rooms`, `room`, `lights` and `security`.

Run `node --test dashboards/wall-panel.test.cjs` with Ruby, TypeScript, Playwright and Chromium available. Build with `tsc --strict --target ES2022 --outDir /tmp/wall-build dashboards/wall-whiteboard.ts`. Deploy the generated `wall-whiteboard.js` to `/config/hass/www/` (never Git), not the note data. Bump the `extra_module_url` version on upgrades. Initial setup needs an approved HA restart and a browser refresh.

## Validation baseline

`hass check` currently exits 0, but disables five legacy items with missing device IDs: **Open Gate**, **Close Gate**, **Auto Open Garage**, **Auto Close Garage**, and **Unlock Front Door**. Treat this as an existing baseline and report it during validation; do not silently change it during unrelated work.
