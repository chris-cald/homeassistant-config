# Agent rules

- Treat this checkout as the reviewed source for `/config/hass` on `ssh home`; make one bounded change, inspect the diff, validate, commit, and push before host application.
- Do not use Git reset/clean/stash/pull or overwrite the live host tree. Copy only reviewed files after retaining the prior version for rollback.
- Never commit `secrets.yaml`, `.storage`, databases, HACS/custom components, frontend runtime assets, or backups.
- Validate configuration before applying it:

  ```sh
  docker exec homeassistant hass --script check_config --config /config
  ```

- Use the narrowest supported Home Assistant reload. A Home Assistant restart requires explicit maintenance approval; do not run broad Docker Compose deployment commands for configuration-only work.
- After deployment, verify HA HTTP and the affected entity or automation. Roll back the changed file if behavior differs.
- Baseline: `hass check` exits 0 while five legacy automations/scripts are disabled by missing device IDs. Report those items; do not fix them incidentally.
