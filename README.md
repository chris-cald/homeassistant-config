# Home Assistant configuration

This repository is the reviewed source for `/config/hass`. Runtime state, `.storage`, installed custom components, frontend assets, databases, and `secrets.yaml` are intentionally excluded and must be covered by Home Assistant backups.

Before deploying this branch, move the InfluxDB token from the current host configuration into the untracked `/config/hass/secrets.yaml`; the expected key is in `secrets.example.yaml`. Validate on the host with:

```sh
docker exec homeassistant hass --script check_config --config /config
```
