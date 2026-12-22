"""Run with a local Home Assistant Python environment. No HA server or devices."""
import asyncio
import shutil
import sys
import tempfile
from pathlib import Path

from homeassistant import auth, bootstrap, config_entries, loader, setup
from homeassistant.components.media_player import MediaPlayerEntity, MediaPlayerEntityFeature as F
from homeassistant.core import HomeAssistant
from homeassistant.util.yaml import load_yaml

ROOT = Path(__file__).resolve().parents[1]


class Player(MediaPlayerEntity):
    _attr_should_poll = False
    _attr_supported_features = F.VOLUME_SET | F.VOLUME_MUTE | F.PAUSE
    _attr_volume_level = 0.4

    def __init__(self, name, log, sources=None):
        self.entity_id = 'media_player.' + name
        self._attr_name = name
        self._attr_state = 'playing'
        self.log = log
        if sources:
            self._attr_source_list = sources
            self._attr_source = sources[0]
            self._attr_supported_features |= F.SELECT_SOURCE

    async def async_select_source(self, source):
        self.log.append((self.entity_id, 'input', source))
        self._attr_source = source
        self.async_write_ha_state()

    async def async_set_volume_level(self, volume):
        self.log.append((self.entity_id, 'volume', volume))

    async def async_mute_volume(self, mute):
        self.log.append((self.entity_id, 'mute', mute))

    async def async_media_pause(self):
        self.log.append((self.entity_id, 'pause'))


async def test(folder):
    hass = HomeAssistant(folder)
    hass.config.skip_pip = True
    loader.async_setup(hass)
    hass.config_entries = config_entries.ConfigEntries(hass, {})
    assert await bootstrap.async_load_base_functionality(hass)
    hass.auth = await auth.auth_manager_from_config(hass, [], [])
    config = load_yaml(ROOT / 'packages/room_media.yaml')['room_media']
    assert 'media_player' not in config
    assert 'media_player' not in load_yaml(ROOT / 'packages/rooms/family_room.yaml')['family_room_config']
    config.update(load_yaml(ROOT / 'migrations/room_media.yaml')['room_media_import'])
    config['http'] = {'server_host': '127.0.0.1', 'server_port': 18240}
    for domain in ('homeassistant', 'input_select', 'media_player'):
        assert await setup.async_setup_component(hass, domain, config), domain
    log = []
    tablet = Player('kitchen_kitchen_panel_media_player_2', log)
    tablet._attr_supported_features |= F.BROWSE_MEDIA
    panel = Player('kitchen_kitchen_panel_media_player', log)
    echo = Player('kitchen_kitchen_echo_show', log)
    receiver = Player('family_room_receiver', log, ['Xbox', 'Apple TV', 'TV Audio'])
    apple = Player('family_room_apple_tv', log)
    lg = Player('family_room_lg_tv', log)
    marantz = Player('family_room_marantz_nr1606', log)
    family_echo = Player('family_room_family_room_echo', log)
    samsung = Player('samsung_un65js8000', log, ['TV', 'HDMI'])
    game_apple = Player('game_room_tv', log)
    game_echo = Player('game_room_game_room_echo', log)
    await hass.data['media_player'].async_add_entities([
        tablet, panel, echo, receiver, apple, lg, marantz, family_echo, samsung, game_apple, game_echo,
    ])
    await hass.async_start()
    await hass.async_block_till_done()

    async def call(action, entity, **data):
        domain, service = action.split('.')
        await hass.services.async_call(domain, service, {'entity_id': entity, **data}, blocking=True)
        await hass.async_block_till_done()

    commands = []
    hass.bus.async_listen('call_service', lambda event: commands.append(event.data['domain']))

    async def select(room, option, expected):
        commands.clear()
        await call('input_select.select_option', 'input_select.' + room + '_target', option=option)
        state = hass.states.get('media_player.' + room + '_media')
        assert state.attributes.get('active_child') == expected.entity_id, state
        assert not log and commands == ['input_select'], (log, commands)

    try:
        kitchen = 'media_player.kitchen_media'
        entries = hass.config_entries.async_entries('custom_universal_media_player')
        assert len(entries) == 4 and all(e.supports_reconfigure for e in entries)
        for entry in entries:
            assert await hass.config_entries.async_reload(entry.entry_id)
            await hass.async_block_till_done()
        assert hass.states.get(kitchen).attributes['active_child'] == tablet.entity_id
        assert hass.states.get(kitchen).attributes['supported_features'] & F.BROWSE_MEDIA
        assert next(e for e in entries if e.unique_id == 'kitchen_room_media').data['browse_media_entity'] == tablet.entity_id
        assert hass.states.get('media_player.game_room_media').attributes['active_child'] == samsung.entity_id
        assert hass.states.get('media_player.family_room_media').attributes['active_child'] == 'media_player.family_room'
        assert hass.states.get('media_player.family_room').attributes['active_child'] == receiver.entity_id
        assert not log
        print('Four UI entries retain their targets after reload')
        await select('kitchen', 'Tablet', tablet)
        await call('media_player.volume_set', kitchen, volume_level=0.2)
        assert log == [(tablet.entity_id, 'volume', 0.2)], log
        log.clear()
        await select('kitchen', 'Echo Show', echo)
        await call('media_player.volume_mute', kitchen, is_volume_muted=True)
        assert log == [(echo.entity_id, 'mute', True)], log
        log.clear()
        echo._attr_available = False
        echo.async_write_ha_state()
        await hass.async_block_till_done()
        assert hass.states.is_state(kitchen, 'unavailable')
        await select('kitchen', 'Tablet', tablet)
        tablet._attr_state = 'idle'
        tablet.async_write_ha_state()
        await hass.async_block_till_done()
        assert hass.states.get(kitchen).attributes['active_child'] == panel.entity_id, 'direct panel playback'
        tablet._attr_available = False
        tablet.async_write_ha_state()
        await hass.async_block_till_done()
        assert hass.states.get(kitchen).attributes['active_child'] == panel.entity_id
        assert not log
        print('Kitchen target, offline, same-speaker fallback and commands passed')

        game = 'media_player.game_room_media'
        await select('game_room', 'Samsung TV', samsung)
        await call('media_player.select_source', game, source='HDMI')
        assert log == [(samsung.entity_id, 'input', 'HDMI')], log
        log.clear()
        await select('game_room', 'Apple TV', game_apple)
        await call('media_player.media_pause', game)
        assert log == [(game_apple.entity_id, 'pause')], log
        log.clear()
        await select('game_room', 'Echo', game_echo)
        await call('media_player.volume_set', game, volume_level=0.3)
        assert log == [(game_echo.entity_id, 'volume', 0.3)], log
        log.clear()
        print('Game Room TV inputs, Apple TV and Echo passed')

        family = 'media_player.family_room_media'
        theater = hass.states.get('media_player.family_room')
        await select('family_room', 'Home theater', theater)
        assert hass.states.get(family).attributes['source'] == 'Xbox'
        assert theater.attributes['active_child'] == receiver.entity_id, theater
        await call('media_player.select_source', family, source='Apple TV')
        await call('media_player.media_pause', family)
        await call('media_player.volume_set', family, volume_level=0.25)
        await call('media_player.volume_mute', family, is_volume_muted=False)
        await call('media_player.select_source', family, source='TV Audio')
        await call('media_player.media_pause', family)
        assert log == [(receiver.entity_id, 'input', 'Apple TV'), (apple.entity_id, 'pause'),
                       (receiver.entity_id, 'volume', 0.25), (receiver.entity_id, 'mute', False),
                       (receiver.entity_id, 'input', 'TV Audio'), (lg.entity_id, 'pause')], log
        log.clear()
        await select('family_room', 'Marantz music', marantz)
        await call('media_player.media_pause', family)
        assert log == [(marantz.entity_id, 'pause')], log
        log.clear()
        await select('family_room', 'Echo', family_echo)
        assert 'source_list' not in hass.states.get(family).attributes
        await call('media_player.volume_set', family, volume_level=0.1)
        assert log == [(family_echo.entity_id, 'volume', 0.1)], log
        assert hass.states.get(game).attributes['active_child'] == game_echo.entity_id
        assert hass.states.get(kitchen).attributes['active_child'] == panel.entity_id
        print('Family Room input, transport, receiver volume, music, Echo and room isolation passed')

        preview = load_yaml(ROOT / 'dashboards/room-media-preview.yaml')
        rooms = preview['views'][0]['cards']
        assert len(rooms) == 3
        for card, room in zip(rooms, ['kitchen', 'family_room', 'game_room'], strict=True):
            picker, controls = card['cards']
            assert card['type'] == 'vertical-stack' and picker['type'] == 'entities'
            assert picker['entities'] == ['input_select.' + room + '_target']
            assert controls['type'] == 'media-control' and controls['entity'] == 'media_player.' + room + '_media'
        print('Native card bindings passed')
    finally:
        await hass.async_stop()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as folder:
        shutil.copytree(sys.argv[1], Path(folder) / 'custom_components/custom_universal_media_player')
        asyncio.run(test(folder))
