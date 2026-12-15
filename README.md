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

## Validation baseline

`hass check` currently exits 0, but disables five legacy items with missing device IDs: **Open Gate**, **Close Gate**, **Auto Open Garage**, **Auto Close Garage**, and **Unlock Front Door**. Treat this as an existing baseline and report it during validation; do not silently change it during unrelated work.
