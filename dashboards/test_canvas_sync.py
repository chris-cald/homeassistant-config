"""Test the installed shell_command contract in an isolated HA config directory."""
import asyncio
import base64
import json
import shutil
import tempfile
from pathlib import Path

from homeassistant import bootstrap, config_entries, loader, setup
from homeassistant.core import HomeAssistant
from homeassistant.util.yaml import load_yaml

ROOT = Path(__file__).resolve().parents[1]


async def test(folder):
    config = load_yaml(ROOT / 'packages/canvas_sync.yaml')['canvas_sync']
    shutil.copy(ROOT / 'wall_canvas.py', folder)
    for name, command in config['shell_command'].items():
        config['shell_command'][name] = command.replace('/config/', folder + '/')
    hass = HomeAssistant(folder)
    hass.config.skip_pip = True
    loader.async_setup(hass)
    hass.config_entries = config_entries.ConfigEntries(hass, {})
    assert await bootstrap.async_load_base_functionality(hass)
    assert await setup.async_setup_component(hass, 'shell_command', config)

    async def call(action, **data):
        return await hass.services.async_call('shell_command', 'whiteboard_' + action + '_channel',
                                               data, blocking=True, return_response=True)

    async def read():
        result = await call('load')
        assert result['returncode'] == 0
        return json.loads(result['stdout'])

    def payload(board, revision):
        raw = base64.b64encode(json.dumps(board).encode()).decode() if board else ''
        return dict(channel='canvas_studio', revision=revision,
                    **{f'c{i}': raw[i*60000:(i+1)*60000] for i in range(6)})

    try:
        empty = await read()
        assert empty['revision'] == 0 and empty['operations'] == []
        board = {'operations': [{'type': 'text', 'text': 'Hello ✏️' * 6000}], 'baseImage': None}
        first = payload(board, 0)
        assert first['c1'] and (await call('save', **first))['returncode'] == 0
        assert await read() == dict(board, revision=1)
        for bad in [dict(first, revision=1, channel='../other'), dict(first, revision=1, c0='!'),
                    payload({'operations': 'bad'}, 1), payload(None, 0)]:
            assert (await call('save', **bad))['returncode'] != 0
            assert await read() == dict(board, revision=1)
        results = await asyncio.gather(call('save', **payload(None, 1)), call('save', **payload(None, 1)))
        assert sum(r['returncode'] == 0 for r in results) == 1
        assert await read() == dict(empty, revision=2)
        assert not (Path(folder) / 'www').exists()
        print('Private HA actions: multi-chunk, invalid data, stale/concurrent clear and reload passed')
    finally:
        await hass.async_stop()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(test(folder))
