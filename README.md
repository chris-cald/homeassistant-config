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

- **Home:** tap the room heading to change rooms without replacing the clock, hourly Pirate Weather, three-day Family calendar, reminders or Canvas. Kitchen is the default. The selected room is remembered per browser. Tap **⋮** for the room controller’s **Speaker** selector. Tablet follows Music Assistant or direct Panel Assistant playback. The speaker selection (Tablet or Echo Show) is shared per room and changes only the control target. It never moves audio, plays, stops or powers a device. `packages/room_media.yaml` defines the three room target dropdowns, not the players. See `dashboards/room-media-preview.yaml` for native card examples. Family Room uses the main receiver only, not Zone 2. Canvas Studio fits the drawing into the remaining height (144px minimum, then scroll). Pinch and pan with two fingers in preview; pinch back to fit. Tap to edit full screen. The preview and editor fit the ink on entry, then allow manual zoom. Done or Escape returns to the same drawing. Canvas uses the private `canvas_studio` channel, not the original board sensor. Wait for Saving to finish before leaving. Requires `calendar-card-pro` and `whiteboard-canvas-card` (tested with 1.3.0).
- **Room configuration:** edit `rooms` on the first `custom:wall-room` card. Each entry sets the heading, light and optional climate override. Names match HA areas unless `area` is specified. The heading follows the HA area icon, falling back to a house. Tap the light badge to toggle, or hold for More Info. For native light groups, keep the bulbs visible so their controls appear below the group dimmer. The second card uses visible media players assigned to that area, including inherited device areas. Entity assignments take precedence. Prefer a universal player, otherwise use the first match; hide the card if none match. Assign Kitchen Media to Kitchen and Game Room Media to Game Room in HA. Changing rooms never sends player commands. The remaining subviews are `lights` and `security`.

`wall-music.js` renders the room slots with native HA heading and media-control cards and adds a target tile inside More Info for the three universal controllers. Retest that dialog on frontend upgrades. HA supplies Browse on both the card and More Info when the player supports `BROWSE_MEDIA`. Kitchen uses `browse_media_entity: media_player.kitchen_kitchen_panel_media_player_2` (Music Assistant tablet). The native browser does not send a wall-selected MA username. Choose Tablet for music; the Echo Show cannot play arbitrary stream URLs.

Home keeps the native `custom:whiteboard-canvas-card` and its visual editor. `hide_header` alone does not disable drawing. The preview module enhances the `canvas_studio` channel only on `/wall-panel` and `/wall-panel/home`. It uses Canvas Studio 1.3's render method and shadow DOM; retest when upgrading. `packages/canvas_sync.yaml` registers `shell_command.whiteboard_save_channel` and `shell_command.whiteboard_load_channel`. Install `wall_canvas.py` in `/config`, never `/config/www`. Authenticated household users share `/config/.wall-canvas.json`. The private adapter replaces peer broadcasts and the card’s public cache with version-checked saves after 1.2 seconds idle or closing, and refreshes idle screens every 12 seconds. It rejects stale writes and boards over 192,000 UTF-8 bytes in the editor. On conflict, archive locally with Save + New before reloading; do not assume changes merged. Removing the module returns the normal editable card without private restore. Run `dashboards/test_canvas_sync.py` with the HA Python environment.

**Room lights:** Settings → Devices & services → Helpers → the room’s Light Group → Options. Keep **Hide members** and **All entities** off. The live helper owns membership; `migrations/room_lights.yaml` is a recovery snapshot, not a package. To recreate a missing helper, name it `<area> Group`, verify its entity ID, then set the entity’s display name, area and icon. Upstairs Hall uses the existing `light.second_floor_landing_group`. The Dining Room group now includes the lamps, so First Floor also controls them.

**Room media:** Settings → Devices & services → [Custom universal media player](https://github.com/bastgau/ha-custom-universal-media-player/releases/tag/v1.11.0) → ⋮ → Reconfigure. Kitchen Media, Game Room Media and Family Room select the target. In Family Room’s More Info, **Speaker** selects Home theater, Marantz music or Echo without moving playback. Name the entry and entity `media_player.family_room_media` **Family Room**, assign it to the Family Room area and expose it to Assist. Keep `media_player.family_room` as **Family Room Theater** in the same area, hidden and not exposed to Assist. Theater automations still use that ID; use explicit receiver targets for source and volume, not the active video child. Back up UI edits using Export full configuration.

- Expose only the three top-level room players to Assist. For each configured child (including the nested theater’s children), turn off Assist exposure and hide the entity, **not** disable it. Leave standalone players and duplicates outside the child lists unchanged. Review visibility when editing children; this is a registry setting, not automatic.
- Manual install, outside Git: v1.11.0 release ZIP (SHA-256 `2656145ad17614ba2588d1d1a9722f02c5e176b15df21f802aa13dc1ce43be7c`) under `custom_components/custom_universal_media_player/`. Apply `patches/custom-universal-media-player-ui-refresh.patch` from the config root before startup. The stock release can lose routing after a UI save. Retest before upgrades: `python dashboards/test_room_media.py /path/to/custom_universal_media_player` in an HA Python environment.
- `migrations/room_media.yaml` is a one-time import snapshot, **not** live configuration. Only for initial setup: stage as `packages/room_media_import.yaml` for one approved startup, verify the four entries and remove the import file immediately or it will overwrite UI edits on restart. Match replacements by unique ID, retire only the inactive `universal` registry entries and restore the original entity IDs, area and Assist options. The import warning may remain until the next normal restart.

Tap names to show events mentioning any selected person, then Car to require travel as well. Mentions are not confirmed attendance. Next counts down to the next matching timed event. All resets this tablet; five minutes of inactivity does too. Reminders and the tap-to-open calendar stay unfiltered. Hold to add an event. `wall-calendar.ts` depends on Calendar Card Pro 7.0.0's private visible-event getter; retest before upgrades. The reusable daily sensors are independent of the tablet filters.

`packages/wall_day.yaml` uses Waste Collection Schedule's static sources (Baltimore City 311 verified Tuesday trash, Thursday recycling). The calendar module matches `sensor.wall_trash` and `sensor.wall_recycling` date attributes to the agenda and month headers. Icons stay visible when filtering events. Missing or unavailable dates show no icon. The city lookup has no exception feed. Add announced changes to the affected source's `excludes` and `dates` lists, then check configuration and schedule a restart.

`binary_sensor.wall_commitments` refreshes at startup, template reload, every 15 minutes and on source changes. It matches whole first names in Family/Miles calendar titles and notes and incomplete reminders due today. Miles's calendar also counts for Miles. The car icon skips empty, virtual and home locations. Exact zone names and latitude,longitude pairs use `home_radius_mi` (0.25; HA configured in miles). Other places, including unmatched street addresses, imply travel. No geocoding or appointment text in sensor attributes.

Run `CANVAS_JS=/path/to/whiteboard-canvas-card.js CALENDAR_JS=/path/to/calendar-card-pro.js TODOS_JS=/path/to/todos.js node --test dashboards/wall-*.test.cjs` with Ruby, TypeScript, Playwright and Chromium available. To exercise HA in a temporary directory, pass a JSON array of the package and dashboard YAML strings on stdin to `dashboards/test_wall_day.py` in the HA container with WCS installed. Build with `tsc --strict --target ES2022 --outDir /tmp/wall-build dashboards/wall-*.ts`. Deploy generated JS to `/config/hass/www/` (never Git), not note data. The original `wall-whiteboard.js` uses `extra_module_url`; register `/local/wall-canvas.js?v=6`, `/local/wall-cameras.js?v=6`, `/local/wall-music.js?v=4` and `/local/wall-calendar.js?v=2` as dashboard JavaScript modules. Bump resource versions on upgrades.

## Wall cameras

Blue Iris supplies snapshots and motion through the three `argyle_*` camera and matching binary sensor entities in `dashboards/wall-cameras.ts`. Keep Blue Iris recording directly. The dashboard requests images through HA, not the NVR URL.

For doorbell presses only, use the [Scrypted vendor integration](https://github.com/koush/ha_scrypted/tree/00b20b58b3f0edfc57bf3df0d8c1230154f80703) at `00b20b58` (`scrypted-sdk==0.1.1`). Install only its `custom_components/scrypted` directory outside Git. The two containers share host networking: in Devices & services add Scrypted with host `127.0.0.1:10443` and a dedicated non-admin user. Its panel is available to non-admin HA users, so grant only the intended cameras and event interfaces. Leave NVR and automatic resource registration off. In Configure, enable entity creation for Camera and Doorbell only. This supplies snapshots and device events, not live streams. Do not put credentials or snapshot URLs in the dashboard.

On Home, tap the camera badge beside the room heading for three fresh snapshots, with Front door largest in landscape. Hold the badge for motion sensor details. Tap a tile to expand it or switch views with **All**, **Front door**, **Kitchen door** and **Driveway**. The viewer stays the same size and reuses loaded images. Close and reopen to refresh. An idle board shows a doorbell for 60 seconds or a small motion preview for 15 seconds. Tap an alert to open just that camera, or dismiss with ×. Events during editing, overlays and the first five seconds after input are discarded. The Front door ring uses the old `kitchen_doorbird_d101s` ID; Kitchen door uses `foyer_doorbird_d101s`. Leave `objects` and `vehicle` blank until verified object events are available; motion alone cannot identify people or cars.

## Temporary CalDAV trial

`patches/caldav-2026.12.2.patch` is for the **built-in** integration in HA 2026.12.2 with `caldav==3.7.0a0`, not `/config`. Token-capable config-entry calendars check for changes every minute; idle checks skip full searches until hourly reconciliation. This increases request count. YAML and unsupported calendars retain the 15-minute interval. The wall badge schedule is unchanged.

The two patched Python files live only in the container's writable layer. Restarts keep them; container replacement removes them. To roll back, restore the saved `calendar.py` and `coordinator.py` under `/usr/src/homeassistant/homeassistant/components/caldav/`, check configuration and restart HA with maintenance approval. Do not reapply on upgrade without revalidation.

## Validation baseline

`hass check` currently exits 0, but disables five legacy items with missing device IDs: **Open Gate**, **Close Gate**, **Auto Open Garage**, **Auto Close Garage**, and **Unlock Front Door**. Treat this as an existing baseline and report it during validation; do not silently change it during unrelated work.
