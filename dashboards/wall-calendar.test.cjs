// CALENDAR_JS=/path/to/calendar-card-pro.js node --test dashboards/wall-calendar.test.cjs
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { chromium } = require('playwright');

require('node:test')('Family agenda filters individual shared events, not calendars', async t => {
  const dir = mkdtempSync(tmpdir()+'/wall-calendar-');
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  execFileSync('tsc', ['--strict', '--target', 'ES2022', '--outDir', dir, 'dashboards/wall-calendar.ts'], {stdio:'inherit'});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({hasTouch:true, timezoneId:'UTC'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => route.fulfill({contentType:'text/html', body:'<main style="width:810px"></main>'}));
  await page.goto('http://ha.test/wall-panel/home');
  await page.clock.install({time:new Date('2026-04-21T08:00:00Z')});
  await page.addScriptTag({path:process.env.CALENDAR_JS, type:'module'});
  await page.evaluate(() => {
    const event = (summary, hour, description='', location='') => ({summary, description, location,
      start:{dateTime:`2026-04-21T${hour}:00:00Z`}, end:{dateTime:`2026-04-21T${hour}:30:00Z`}});
    const data = {
      'calendar.family':[event('Shared','09'), event('Chris rehearsal','10'), event('Practice','11','With MELANIE and Chris.'), event('Christmas','12')],
      'calendar.miles':[event('Recital','13')]
    };
    const people = ['chris','melanie','jackson','miles','connor','sydney'];
    const states = Object.fromEntries([...Object.keys(data), ...people.map(p => `person.${p}`)].map(entity_id => [entity_id,
      {entity_id, state:'on', attributes:{friendly_name:entity_id.split('.')[1]}}]));
    const root = document.querySelector('main').attachShadow({mode:'open'});
    window.mount = (entities=Object.keys(data)) => {
      const card = document.createElement('calendar-card-pro');
      card.setConfig({type:'custom:calendar-card-pro', config_version:6, title:'Family calendar', view:'column',
        entities:entities.map(entity => ({entity})), column:{days_to_show:3}, card_height:'440px',
        tap_action:{action:'overlay'}, hold_action:{action:'add-event'}});
      card.hass = {states, locale:{language:'en'}, config:{time_zone:'UTC'}, localize:() => '',
        callApi:async (_,path) => data[path.split(/[/?]/)[1]]};
      root.replaceChildren(card);
    };
    mount();
  });
  const rows = page.locator('.column-events');
  const shown = async () => (await rows.allInnerTexts()).join(' ');
  await rows.getByText('Shared',{exact:true}).waitFor();
  await page.addScriptTag({path:dir+'/wall-calendar.js', type:'module'});
  const chip = name => page.getByRole('button',{name, exact:true});
  assert.match(await shown(),/Christmas/);
  await chip('Mentions Chris').tap();
  assert.match(await shown(),/Chris rehearsal/);
  assert.match(await shown(),/Practice/);
  assert.doesNotMatch(await shown(),/Christmas|Shared|Recital/);
  await chip('Mentions Miles or on Miles calendar').tap();
  assert.match(await shown(),/Recital/);
  assert.match(await shown(),/Practice/);
  await chip('All').tap();
  assert.match(await shown(),/Shared/);
  assert.deepEqual(errors,[]);
});
