// CALENDAR_JS=/path/to/calendar-card-pro.js TODOS_JS=/path/to/todos.js node --test dashboards/wall-calendar.test.cjs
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
  // The separate to-do plugin isn't bundled in the card. Exercise the native
  // overlay handoff even when only the main module is supplied.
  if (!process.env.TODOS_JS) t.diagnostic('No TODOS_JS: testing overlay and to-do routing, not task rendering');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://ha.test') return route.abort();
    if (url.pathname.endsWith('/todos.js')) return process.env.TODOS_JS
      ? route.fulfill({path:process.env.TODOS_JS,contentType:'text/javascript'}) : route.abort();
    return route.fulfill({contentType:'text/html', body:'<main style="width:810px"></main>'});
  });
  await page.goto('http://ha.test/wall-panel/home');
  await page.clock.install({time:new Date('2026-04-21T08:00:00Z')});
  await page.addScriptTag({path:process.env.CALENDAR_JS, type:'module'});
  const config=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e',
    'puts YAML.safe_load(File.read("dashboards/wall-panel.yaml"), aliases:true)["views"][0]["sections"][1]["cards"][0].to_json']));
  await page.evaluate(config => {
    const event = (summary, hour, description='', location='') => ({summary, description, location,
      start:{dateTime:`2026-04-21T${hour}:00:00Z`}, end:{dateTime:`2026-04-21T${hour}:30:00Z`}});
    const data = {
      'calendar.family':[
        event('Shared','09'), event('Chris rehearsal','10','','Zoom meeting'),
        event('School pickup','20','Sydney','Library'), event('SYDNEY: piano','21'),
        event('No school','18'),
        event('Concert','22','after SCHOOL'), event('Visit','23','Sydney'),
        event('Preschool','17','Sydneys'), event('Recital','13','Miles'),
        event('Practice','11','With MELANIE and Chris.','Stadium'), event('Christmas','12','','Town Hall'),
        event('Delivery','14','','Our House'), event('Lesson','15','','https://example.invalid'),
        event('Near','16','','geo:0, 0.003'), event('Far','17','','0, 0.005'),
        event('Stay','18','','porch'), event('Errand','19','','Library')
      ],
      'calendar.miles':[event('Recital','13')]
    };
    const people = ['chris','melanie','jackson','miles','connor','sydney'];
    const states = Object.fromEntries([...Object.keys(data), ...people.map(p => `person.${p}`)].map(entity_id => [entity_id,
      {entity_id, state:'on', attributes:{friendly_name:entity_id.split('.')[1], supported_features:1}}]));
    states['sensor.wall_trash'] = {state:'0', attributes:{'2026-04-21':'Trash','2026-04-28':'Trash'}};
    states['sensor.wall_recycling'] = {state:'2', attributes:{'2026-04-23':'Recycling'}};
    states['todo.reminders'] = {entity_id:'todo.reminders',state:'1',attributes:{friendly_name:'Reminders'}};
    const connection = {
      async subscribeMessage(push,{type,entity_id}) {
        if (type === 'todo/item/subscribe' && entity_id === 'todo.reminders') {
          window.remind = summary => push({items:[{uid:'task',summary,status:'needs_action',due:'2026-04-21'},
            {uid:'later',summary:'Undated errand',status:'needs_action'}]});
          remind('Pack lunch');
        } else if (type === 'calendar/event/subscribe') {
          push({events:data[entity_id].map(e => ({...e,start:e.start.dateTime,end:e.end.dateTime}))});
        } else throw Error(`Unexpected subscription ${type} ${entity_id}`);
        return () => {};
      }
    };
    window.dialogs = [];
    window.addEventListener('show-dialog', ({detail}) => {
      dialogs.push({tag:detail.dialogTag,todos:detail.dialogParams.todos?.setup.reachable});
      if (detail.dialogTag === 'calendar-card-pro-overlay') {
        const overlay = document.createElement(detail.dialogTag);
        overlay.hass = root.firstElementChild.hass;
        document.body.append(overlay);
        overlay.showDialog(detail.dialogParams);
      }
    });
    for (const [key,longitude] of [['home',0],['Porch',0.001],['Library',0.02]]) {
      states['zone.'+key.toLowerCase()] = {attributes:{friendly_name:key,latitude:0,longitude}};
    }
    const root = document.querySelector('main').attachShadow({mode:'open'});
    window.mount = (entities=Object.keys(data), options={}) => {
      const card = document.createElement('calendar-card-pro');
      const sources = entities.includes('calendar.family') && config.profiles ? {
        config_version:7,profiles:config.profiles,filter_duplicates:config.filter_duplicates
      } : {config_version:6,entities:entities.map(entity => ({entity})),todo_lists:[{entity:'todo.reminders'}]};
      card.setConfig({type:'custom:calendar-card-pro', ...sources, title:'Family calendar', view:'column',
        show_empty_days:true, days_to_show:3, card_height:'440px', todos:{...config.todos,view_in:'full_size'},
        overlay:{view:'month',toolbar:{view_switcher_layouts:['month','todos']}},
        tap_action:{action:'overlay'}, hold_action:{action:'add-event'}, ...options});
      card.hass = {states, connection, locale:{language:'en'}, config:{time_zone:'UTC'}, localize:() => '',
        callApi:async (_,path) => data[path.split(/[/?]/)[1]]};
      root.replaceChildren(card);
    };
    mount();
  },config);
  const rows = page.locator('.column-events');
  const shown = async () => (await rows.allInnerTexts()).join(' ');
  await rows.getByText('Shared',{exact:true}).waitFor();
  await page.addScriptTag({path:dir+'/wall-calendar.js', type:'module'});
  const chip = name => page.getByRole('button',{name, exact:true});
  const bar = page.getByRole('group',{name:/Filter events/});
  assert.match(await shown(),/Christmas/);
  await bar.getByText('Next in 1h',{exact:true}).waitFor();
  assert.equal(await bar.evaluate(el => el.scrollWidth <= el.clientWidth && el.offsetHeight === 48),true);
  assert.equal((await page.locator('ha-card').boundingBox()).height,440);
  const positions=()=>page.locator('[id^="calendar-card-day-"]').evaluateAll(days=>days.map(d=>d.getBoundingClientRect().x));
  assert.equal(new Set(await positions()).size,3);
  await page.locator('main').evaluate(e=>e.style.width='345px');
  await page.locator('ha-card:not(.column-view)').waitFor();
  assert.equal(new Set(await positions()).size,1);
  assert.ok(await bar.evaluate(e=>e.scrollWidth<=e.clientWidth));
  await page.locator('main').evaluate(e=>e.style.width='810px');
  await rows.first().waitFor();
  const reminder = text => page.locator('.todo-row').getByText(text,{exact:true}).first();
  if (process.env.TODOS_JS) await reminder('Pack lunch').waitFor();
  const pickups = scope => scope.locator('.wall-pickup').evaluateAll(icons => icons.map(el =>
    [el.closest('[id^="calendar-card-day-"]')?.id.slice(-10),el.getAttribute('aria-label')]));
  const agenda = page.locator('main');
  const dates = [['2026-04-21','Trash pickup'],['2026-04-23','Recycling pickup']];
  assert.deepEqual(await pickups(agenda),dates);
  const pickup = rows.getByText('School pickup',{exact:true});
  assert.equal(await pickup.count(),1);
  assert.equal(await chip('Filter family').count(),0);
  await chip('Filter Sydney').tap();
  assert.match(await shown(),/No school/);
  assert.equal(await pickup.count(),1);
  assert.match(await shown(),/SYDNEY: piano/);
  assert.match(await shown(),/Concert/);
  assert.match(await shown(),/Visit/);
  assert.doesNotMatch(await shown(),/Preschool|Shared|Chris rehearsal|Practice/);
  await chip('Car').tap();
  assert.equal(await pickup.count(),1);
  assert.doesNotMatch(await shown(),/Concert|Visit|SYDNEY|Practice/);
  await chip('All').tap();
  await chip('Filter Melanie').tap();
  assert.equal(await chip('Filter Melanie').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await pickups(agenda),dates);
  if (process.env.TODOS_JS) {
    await page.evaluate(() => remind('Pack snacks'));
    await reminder('Pack snacks').waitFor();
  }
  assert.match(await shown(),/Practice/);
  assert.doesNotMatch(await shown(),/Chris rehearsal|Shared/);
  await chip('Filter Melanie').tap();
  assert.equal(await chip('Filter Melanie').getAttribute('aria-pressed'),'false');
  if (process.env.TODOS_JS) assert.ok(await reminder('Pack snacks').isVisible());
  assert.match(await shown(),/Shared/);
  await chip('Filter Chris').tap();
  await bar.getByText('Next in 2h',{exact:true}).waitFor();
  assert.match(await shown(),/Chris rehearsal/);
  assert.match(await shown(),/Practice/);
  assert.doesNotMatch(await shown(),/Christmas|Shared|Recital/);
  await chip('Filter Melanie').tap();
  assert.equal(await rows.getByText('Practice',{exact:true}).count(),1);
  await chip('Filter Miles').tap();
  assert.match(await shown(),/Recital/);
  assert.match(await shown(),/Practice/);
  await chip('Car').tap();
  assert.match(await shown(),/Practice/);
  assert.doesNotMatch(await shown(),/Recital|Chris rehearsal|Christmas/);
  await chip('All').tap();
  assert.match(await shown(),/Shared/);
  await chip('Car').press('Enter');
  const away = await shown();
  for (const title of ['Christmas','Far','Errand','Practice']) assert.ok(away.includes(title), title);
  assert.doesNotMatch(away,/Shared|Chris rehearsal|Recital|Delivery|Lesson|Near|Stay/);
  await bar.getByText('Next in 3h',{exact:true}).waitFor();
  await page.clock.fastForward(4*60000);
  await bar.getByText('Next in 2h 56m',{exact:true}).waitFor();
  await chip('Filter Connor').tap();
  assert.doesNotMatch(await bar.innerText(),/Next in/);
  if (process.env.TODOS_JS) assert.ok(await reminder('Pack snacks').isVisible());
  await page.clock.fastForward(2*60000);
  assert.equal(await chip('Car').getAttribute('aria-pressed'),'true');
  await page.clock.fastForward(3*60000);
  await rows.getByText('Shared',{exact:true}).waitFor();
  assert.equal(await chip('All').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await page.evaluate(() => dialogs),[],'chips never fire the card actions');
  const header = page.locator('.card-header');
  await chip('Car').tap();
  await header.tap();
  assert.equal(await page.evaluate(() => dialogs[0]?.tag),'calendar-card-pro-overlay');
  assert.equal(await page.evaluate(() => dialogs[0]?.todos),true);
  const overlay = page.locator('calendar-card-pro-overlay');
  await overlay.getByText('Shared',{exact:true}).first().waitFor();
  if (process.env.TODOS_JS) await overlay.locator('.todo-row').getByText('Pack snacks',{exact:true}).first().waitFor();
  assert.equal(await overlay.locator('.wall-filters').count(),0);
  assert.deepEqual(await pickups(overlay),[...dates,['2026-04-28','Trash pickup']]);
  await overlay.evaluate(el => el.remove());
  assert.doesNotMatch(await shown(),/Shared/);
  await header.click({delay:700});
  assert.equal(await page.evaluate(() => dialogs[1]?.tag),'calendar-card-pro-event-popover');
  const navigate = path => page.evaluate(path => {
    history.pushState(null,'',path);
    window.dispatchEvent(new Event('location-changed'));
  },path);
  await navigate('/wall-panel/kitchen');
  await bar.waitFor({state:'detached'});
  await rows.getByText('Shared',{exact:true}).waitFor();
  await navigate('/wall-lab/home');
  await page.evaluate(() => mount());
  await chip('All').waitFor();
  await navigate('/wall-panel');
  await page.evaluate(() => mount());
  await chip('All').waitFor();
  await rows.getByText('Shared',{exact:true}).waitFor();
  await chip('Car').tap();
  assert.doesNotMatch(await shown(),/Shared/);
  // The plugin can schedule another render immediately after header loss.
  // Trigger the render directly rather than racing the disappearing controls.
  await page.locator('calendar-card-pro').evaluate(card => {
    card.shadowRoot.querySelector('.header-container').remove();
    card.requestUpdate();
  });
  await bar.waitFor({state:'detached'});
  await rows.getByText('Shared',{exact:true}).waitFor();
  await page.evaluate(() => mount(undefined,{hide_when_empty:true,todo_lists:[]}));
  await rows.getByText('Shared',{exact:true}).waitFor();
  assert.equal(await bar.count(),0);
  await page.evaluate(() => mount());
  await chip('All').waitFor();
  await page.locator('calendar-card-pro').evaluate(card => card.editMode = true);
  await bar.waitFor({state:'detached'});
  await page.evaluate(() => mount(['calendar.family'],{title:undefined,view:'list'}));
  await bar.waitFor();
  assert.deepEqual(await pickups(agenda),dates);
  await page.locator('calendar-card-pro').evaluate(card => {
    const states = {...card.hass.states, 'sensor.wall_trash':{state:'unavailable',attributes:{'2026-04-21':'Trash'}},
      'sensor.wall_recycling':{state:'1',attributes:{'2026-04-22':'Recycling'}}};
    card.hass = {...card.hass,states};
  });
  await page.clock.fastForward(60000);
  await page.locator('#calendar-card-day-2026-04-22 .wall-pickup').waitFor({state:'attached'});
  assert.deepEqual(await pickups(agenda),[['2026-04-22','Recycling pickup']]);
  if (process.env.TODOS_JS) {
    await page.locator('main').evaluate(e=>e.style.width='335px');
    await page.evaluate(({todos,toolbar,column})=>mount(['calendar.family'],{title:undefined,todos,toolbar,column}),config);
    await page.getByRole('button',{name:/Pack (lunch|snacks)/}).first().waitFor();
    const undated=page.getByText('Undated errand',{exact:true}).first();
    assert.equal(await undated.isVisible(),false);
    const allTasks=page.getByRole('button',{name:/^To.dos$/i});
    await allTasks.tap();
    await undated.waitFor();
    await bar.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Columns'}).tap();
    await bar.waitFor();
    await page.locator('main').evaluate(e=>e.style.width='810px');
  }
  // A visual editor save can change a chip's name, ID and filter without a remount.
  await page.locator('calendar-card-pro').evaluate((card,cfg) => {
    cfg.profiles.splice(1,6,{id:'club',name:'Club',calendars:[{entity:'calendar.family',allowlist:'Practice'}]});
    card.setConfig(cfg);
  },config);
  await chip('Filter Club').tap();
  await rows.getByText('Practice',{exact:true}).waitFor();
  assert.doesNotMatch(await shown(),/Shared|Concert/);
  assert.equal(await chip('Filter Sydney').count(),0);
  await page.evaluate(() => mount(['calendar.miles']));
  await rows.getByText('Recital',{exact:true}).waitFor();
  assert.equal(await bar.count(),0);
  await navigate('/other/home');
  await page.evaluate(() => mount());
  await rows.getByText('Shared',{exact:true}).waitFor();
  assert.equal(await bar.count(),0);
  assert.deepEqual(errors,[]);
});
