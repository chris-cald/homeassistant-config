"""Run in an isolated HA process with the installed WCS, never the live instance."""
import asyncio
import json
import os
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

from homeassistant import auth, bootstrap, config_entries, loader, setup
from homeassistant.core import HomeAssistant, SupportsResponse
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM
from homeassistant.util.yaml import parse_yaml


async def test(folder, package, view):
    os.chdir(folder)
    Path('custom_components').mkdir()
    Path('custom_components/waste_collection_schedule').symlink_to('/config/custom_components/waste_collection_schedule')
    hass = HomeAssistant(folder)
    hass.config.skip_pip = True
    loader.async_setup(hass)
    hass.config_entries = config_entries.ConfigEntries(hass, {})
    assert await bootstrap.async_load_base_functionality(hass)
    await hass.config.async_set_time_zone('America/New_York')
    hass.auth = await auth.auth_manager_from_config(hass, [], [])
    hass.config.units = US_CUSTOMARY_SYSTEM
    package['http'] = {'server_host': '127.0.0.1', 'server_port': 18239}
    for domain in ('homeassistant', 'http', 'waste_collection_schedule', 'template'):
        assert await setup.async_setup_component(hass, domain, package), domain
    await hass.async_block_till_done()
    for name in ('ann', 'jo', 'miles', 'pat', 'chris', 'jackson', 'melanie', 'connor', 'sydney'):
        hass.states.async_set('person.' + name, 'home', {'friendly_name':name.title()})
    for name, lat in [('Home',39), ('Next door',39.001), ('School',39.01)]:
        hass.states.async_set('zone.' + name.lower().replace(' ', '_'), '0',
                              {'friendly_name':name, 'latitude':lat, 'longitude':-76})
    hass.states.async_set('person.jo', 'home', {'friendly_name':'Jo', 'entity_picture':'/local/example.png'})
    family = [{'summary':'Annual review', 'description': 'JO, attend', 'location':'https://meet.google.com/abc'},
              {'summary':'Planning with Chris', 'location':'Next door'}]
    miles = [{'summary':'Practice', 'location':'39.003,-76'}]
    items = [{'summary':'Pat: forms', 'due':date.today().isoformat()},
             {'summary':'Ann', 'due':(date.today()+timedelta(days=1)).isoformat()}, {'summary':'Ann'}]

    async def events(call):
        assert call.data['start_date_time'].startswith(date.today().isoformat() + 'T00:00:00')
        assert call.data['end_date_time'].startswith((date.today()+timedelta(days=1)).isoformat() + 'T00:00:00')
        for item in family + miles:
            item['start'] = date.today().isoformat()
        return {'calendar.family':{'events':family}, 'calendar.miles':{'events':miles}}

    async def reminders(call):
        assert call.data['status'] == ['needs_action']
        return {'todo.reminders':{'items':items}}

    hass.services.async_register('calendar','get_events',events,supports_response=SupportsResponse.ONLY)
    hass.services.async_register('todo','get_items',reminders,supports_response=SupportsResponse.ONLY)
    await hass.async_start()
    await hass.async_block_till_done()
    for kind, weekday in [('trash', 1), ('recycling', 3)]:
        state = hass.states.get('sensor.wall_' + kind)
        assert state and int(state.state) == (weekday - date.today().weekday()) % 7, state
    def visible():
        result = []
        for badge in view['badges']:
            assert badge['type'] == 'entity'
            condition, = badge['visibility']
            assert condition['condition'] == 'state' and hass.states.get(condition['entity'])
            if hass.states.is_state(condition['entity'], condition['state']):
                result.append((badge['entity'], badge.get('name')))
        return result

    hass.states.async_set('sensor.wall_trash', '0')
    hass.states.async_set('sensor.wall_recycling', '1')
    assert visible() == [('sensor.wall_trash',None), ('sensor.wall_recycling','→'),
                         ('person.chris',None), ('person.miles',None)], visible()
    hass.states.async_set('sensor.wall_trash', 'unavailable')
    hass.states.async_set('sensor.wall_recycling', '2')
    print('Weekly WCS sensors and native header badges passed')
    sensor = 'binary_sensor.wall_commitments'
    state = hass.states.get(sensor)
    assert state and sorted(state.attributes['people']) == ['person.chris','person.jo','person.miles','person.pat'], state
    assert not state.attributes['car'] and visible() == [('person.chris',None), ('person.miles',None)]
    miles.clear()
    items.clear()
    for i, (location, car) in enumerate([('Home', False), ('Zoom meeting',False), ('School', True),
                                         ('39.004, -76',True), ('Dentist', True), ('geo:39.001,-76',False),
                                         ('Home Depot',True), ('',False)]):
        family[:] = [{'summary':'Planning', 'location':location}]
        hass.states.async_set('calendar.family', str(i))
        await hass.async_block_till_done()
        state = hass.states.get(sensor)
        assert state.attributes['car'] == car and not state.attributes['people'], (location,state)
        assert visible() == ([('binary_sensor.wall_car_needed',None)] if car else []), visible()
        assert (state.state == 'on') == car
    family[:] = [{'summary':'Sydney, Melanie, Jackson and Connor'}]
    hass.bus.async_fire('event_template_reloaded')
    await hass.async_block_till_done()
    assert [entity for entity, _ in visible()] == ['person.melanie','person.jackson','person.connor','person.sydney']
    print('Today participants, reload, local distance and virtual meetings passed')
    await hass.async_stop(force=True)


if __name__ == '__main__':
    package, dashboard = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as folder:
        asyncio.run(test(folder, parse_yaml(package)['wall_day'], parse_yaml(dashboard)['views'][0]))
