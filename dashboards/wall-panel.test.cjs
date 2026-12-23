// Run from the repo root with Playwright on NODE_PATH and tsc on PATH.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { chromium } = require('playwright');

const test = require('node:test');
const views = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e',
  'puts YAML.safe_load(File.read(ARGV[0]), aliases: true).to_json',
  'dashboards/wall-panel.yaml'])).views;
const [home] = views;
const find = type => home.sections.flatMap(s => s.cards).find(c => c.type === type);
const legacyMusic = views.find(v => v.path === 'kitchen').sections.at(-1).cards.at(-2);

test('Home keeps room navigation, controls and three-day family agenda', () => {
  assert.equal(home.path, 'home');
  assert.equal(home.type, 'sections');
  assert.equal(find('custom:whiteboard-canvas-card').sync_channel, 'canvas_studio');
  assert.equal(find('custom:whiteboard-canvas-card').enable_sync, true);
  assert.deepEqual(home.sections[2].cards.map(c => c.type), ['media-control']);
  assert.equal(find('media-control').entity, 'media_player.kitchen_media');
  assert.equal(find('weather-forecast').forecast_slots, 24);
  assert.equal(find('weather-forecast').entity, 'weather.exterior_pirate_weather');
  assert.equal(find('custom:auto-entities'), undefined, 'person and car filters belong in the agenda only');
  assert.equal(find('markdown'), undefined);
  const room = find('heading');
  const [lights,climate,cameras] = room.badges;
  assert.equal(cameras.entity,'binary_sensor.argyle_all_cameras_cycle_motion');
  assert.deepEqual(cameras.tap_action,{action:'fire-dom-event',wall_cameras:true});
  assert.equal(room.heading, 'Kitchen');
  assert.equal(room.tap_action.navigation_path, '/wall-panel/rooms');
  const choices = views.find(v => v.path === 'rooms').sections[0].cards[0].cards;
  const route = name => choices.find(c => c.name === name).tap_action.navigation_path;
  assert.equal(route('Kitchen'), '/wall-panel/home');
  assert.notEqual(route('Family Room'), route('Kitchen'));
  for (const choice of choices) assert.ok(views.some(v => '/wall-panel/'+v.path === route(choice.name)));
  assert.equal(lights.entity, 'light.kitchen_group');
  assert.equal(lights.tap_action.action, 'toggle');
  assert.equal(lights.hold_action.action, 'more-info');
  assert.equal(climate.entity, 'climate.downstairs_2');
  const calendar = find('custom:calendar-card-pro');
  assert.equal(calendar.view, 'column');
  // Calendar Card Pro switches to list on narrow screens.
  for (const mode of ['column', 'list']) {
    const agenda = {...calendar, ...calendar[mode]};
    assert.equal(agenda.days_to_show, 3);
    assert.equal(agenda.show_empty_days, true);
    assert.equal(agenda.show_past_events, true);
  }
  assert.deepEqual(calendar.entities.map(c => c.entity), ['calendar.family']);
  assert.equal(calendar.title, undefined);
  assert.equal(calendar.todo_lists[0].entity, 'todo.reminders');
  assert.equal(calendar.tap_action.action, 'overlay');
  assert.equal(calendar.overlay.view, 'month');
  assert.equal(calendar.hold_action.action, 'add-event');
});

test('music profiles isolate requests and never send a stream to the Echo', async t => {
  const dir = mkdtempSync(tmpdir()+'/wall-music-');
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  execFileSync('tsc', ['--strict','--target','ES2022','--outDir',dir,'dashboards/wall-music.ts'], {stdio:'inherit'});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({viewport:{width:360,height:680},hasTouch:true});
  p.setDefaultTimeout(3000);
  await p.addScriptTag({path:dir+'/wall-music.js'});
  await p.evaluate(config => {
    const card = document.createElement('wall-music');
    card.setConfig(config);
    window.calls = [];
    card.hass = {callWS: async req => {
      if (req.type==='config/entity_registry/get' && req.entity_id===config.entity)
        return {config_entry_id:'ma',platform:'music_assistant'};
      calls.push(req);
      const {username} = req.service_data;
      if (username==='wall_guest' && !window.guestReady) throw {code:'service_validation_error'};
      if (username==='chris') return new Promise(resolve => window.finish = () => resolve({response:{items:[{name:'Private',uri:'library://playlist/7'}]}}));
      if (req.service==='play_media') {
        if (!window.free) throw {message:'Stream limit reached'};
        return;
      }
      if (req.service==='search') return {response:{tracks:[{name:'Morning',uri:'library://track/8',media_type:'track'}]}};
      return {response:{items:[{name:'Jazz',uri:'library://playlist/1',media_type:'playlist'}]}};
    }};
    document.body.append(card);
  }, legacyMusic.cards[0].card);
  const tap = name => p.getByRole('button',{name,exact:true}).tap();
  await tap('Browse music as Chris');
  await p.waitForFunction(() => !!window.finish);
  await tap('Done');
  await tap('Browse music as Guest');
  await p.getByText(/Guest.*not set up/i).waitFor();
  await p.evaluate(() => finish());
  assert.equal(await p.getByText('Private').count(),0);
  await tap('Done');
  await tap('Browse music as Melanie');
  await p.getByText('Jazz',{exact:true}).waitFor();
  await p.getByRole('searchbox').fill('Morning');
  await p.getByRole('searchbox').press('Enter');
  await p.getByText('Morning',{exact:true}).tap();
  await p.getByText(/one stream/i).waitFor();
  await p.evaluate(() => window.free = true);
  await p.getByText('Morning',{exact:true}).tap();
  await p.getByRole('dialog').waitFor({state:'hidden'});
  await p.evaluate(() => window.guestReady = true);
  await tap('Browse music as Guest');
  await p.getByText('Jazz',{exact:true}).tap();
  const calls = await p.evaluate(() => window.calls);
  assert.deepEqual(calls.map(c=>[c.service,c.service_data.username]), [
    ['get_library','chris'],['get_library','wall_guest'],['get_library','melanie'],['search','melanie'],
    ['play_media','melanie'],['play_media','melanie'],['get_library','wall_guest'],['play_media','wall_guest']]);
  assert.equal(calls[3].service_data.name,'Morning');
  for (const req of calls) {
    assert.equal(req.domain,'music_assistant');
    if (req.service==='play_media') {
      assert.equal(req.target.entity_id,'media_player.kitchen_kitchen_panel_media_player_2');
      assert.equal(req.service_data.media_id,req.service_data.username==='melanie'?'library://track/8':'library://playlist/1');
    } else assert.equal(req.service_data.config_entry_id,'ma');
  }
});

test('Kitchen More Info remembers a local profile and never moves playback on selection', async t => {
  const dir = mkdtempSync(tmpdir()+'/wall-info-');
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  execFileSync('tsc',['--strict','--target','ES2022','--outDir',dir,'dashboards/wall-music.ts'],{stdio:'inherit'});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({viewport:{width:360,height:680},hasTouch:true});
  p.setDefaultTimeout(2500);
  await p.route('http://ha.test/**',r=>r.fulfill({body:'<body></body>',contentType:'text/html'}));
  await p.goto('http://ha.test/wall-panel/home');
  await p.addScriptTag({path:dir+'/wall-music.js'});
  await p.evaluate(async () => {
    window.calls=[];
    const target={state:'Tablet', attributes:{options:['Tablet','Echo Show']}};
    customElements.define('more-info-media_player',class extends HTMLElement {
      constructor(){super();this.attachShadow({mode:'open'});}
      addController(c){this.controller=c;}
      removeController(){this.controller=null;}
      disconnectedCallback(){this.controller?.hostDisconnected();}
    });
    let root=document.body;
    for (const tag of ['home-assistant','ha-more-info-dialog','ha-more-info-info','more-info-content'])
      root=root.appendChild(document.createElement(tag)).attachShadow({mode:'open'});
    window.showInfo=(entity_id='media_player.kitchen_media')=>{
      const panel=document.createElement('more-info-media_player');
      panel.stateObj={entity_id};
      panel.hass={states:{'input_select.kitchen_target':target},callService:async (domain,service,data)=>{
        calls.push([domain,service,data]);target.state=data.option;panel.controller.hostUpdated();
      },callWS:async req=>{
        if(req.type==='config/entity_registry/get')return {platform:'music_assistant',config_entry_id:'ma'};
        calls.push([req.domain,req.service,req.service_data.username]);return {response:{items:[]}};
      }};
      root.replaceChildren(panel);
      window.dispatchEvent(new CustomEvent('hass-more-info',{detail:{entityId:entity_id}}));
    };
    showInfo();
  });
  const speaker=p.getByLabel('Speaker',{exact:true}),profile=p.getByLabel('Profile',{exact:true});
  const browse=p.getByRole('button',{name:'Browse music'});
  await profile.waitFor();
  assert.deepEqual(await profile.locator('option').evaluateAll(els=>Object.fromEntries(els.filter(e=>e.value).map(e=>[e.label,e.value]))),legacyMusic.cards[0].card.profiles);
  await profile.selectOption('melanie');await speaker.selectOption('Echo Show');
  assert.ok(await browse.isDisabled());await speaker.selectOption('Tablet');
  await p.evaluate(()=>showInfo());assert.equal(await profile.inputValue(),'melanie');
  await browse.tap();await p.getByText(/Nothing here/).waitFor();
  assert.deepEqual(await p.evaluate(()=>calls),[
    ...['Echo Show','Tablet'].map(option=>['input_select','select_option',{entity_id:'input_select.kitchen_target',option}]),
    ['music_assistant','get_library','melanie']]);
  await p.evaluate(()=>showInfo('media_player.family_room'));assert.equal(await speaker.count(),0);
});

test('Family Room exposes one room player and a target selector, not the theater', () => {
  const cards = views.find(v => v.path === 'room').sections.at(-1).cards;
  assert.deepEqual(cards.map(c => c.entity).filter(Boolean), ['input_select.family_room_target', 'media_player.family_room_media']);
  assert.equal(cards.at(-1).type, 'media-control');
  assert.ok(!JSON.stringify(views).includes('"media_player.family_room"'));
});

test('room media and shared whiteboard', async t => {
  const rooms = views.filter(v => !v.subview);
  assert.equal(rooms.length, 9);
  const canvasConfig = find('custom:whiteboard-canvas-card');
  for (const room of rooms.slice(1)) {
    let media = room.sections.at(-1).cards.at(-2);
    const board = room.sections.at(-1).cards.at(-1);
    assert.equal(board.type, 'custom:wall-whiteboard');
    if (room.path === 'kitchen') {
      assert.equal(media.cards[0].card.type, 'custom:wall-music');
      assert.ok(media.cards[0].conditions.some(c => c.entity === 'input_select.kitchen_target' && c.state === 'Tablet'));
      assert.equal(media.cards[1].entity, 'input_select.kitchen_target');
      assert.equal(media.cards[2].entity, 'media_player.kitchen_media');
      continue;
    }
    if (room.path === 'game-room') {
      assert.equal(media.cards[0].entity, 'input_select.game_room_target');
      media = media.cards[1];
    }
    assert.equal(media.type, 'tile');
    assert.equal(media.entity, room.path === 'game-room' ? 'media_player.game_room_media' : 'media_player.family_room_media');
    for (const prefix of ['', 'icon_']) {
      assert.equal(media[prefix+'tap_action'].action, 'none');
      assert.equal(media[prefix+'hold_action'].action, 'more-info');
    }
  }
  const dir = mkdtempSync(tmpdir()+'/wall-panel-');
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  execFileSync('tsc', ['--strict', '--target', 'ES2022', '--outDir', dir, 'dashboards/wall-whiteboard.ts', 'dashboards/wall-canvas.ts'], {stdio:'inherit'});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:800}, hasTouch:true});
  page.setDefaultTimeout(3000);
  if (process.env.CANVAS_JS) {
    await page.route('http://ha.test/**', route => route.fulfill({contentType:'text/html',body:'<style>body{margin:0}ha-card{display:block}</style><section style="height:475px"></section><main></main>'}));
    await page.goto('http://ha.test/wall-panel/home');
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addScriptTag({path:process.env.CANVAS_JS});
    await page.addScriptTag({path:dir+'/wall-canvas.js', type:'module'});
    await page.evaluate(config => {
      const tag = config.type.slice(7);
      const card = document.createElement(tag);
      if (card.constructor.getConfigElement().localName !== 'whiteboard-canvas-card-editor') throw Error('Missing community editor');
      card.setConfig({...config, enable_sync:false});
      document.querySelector('main').append(card);
      card.hass = {states:{}};
    }, canvasConfig);
    const open = page.getByRole('button',{name:'Edit Canvas Studio'});
    const canvas = page.locator('#viewport');
    const toolbar = page.locator('.toolbar');
    await canvas.waitFor();
    assert.equal(await toolbar.isVisible(),false);
    const ink = () => page.locator('#drawCanvas').evaluate(c => c.toDataURL().length);
    const blank = await ink();
    await page.mouse.move(300,550); await page.mouse.down(); await page.mouse.move(420,610,{steps:6}); await page.mouse.up();
    assert.equal(await ink(),blank, 'preview must never accept ink');
    if (await toolbar.isVisible()) await page.getByRole('button',{name:'Done'}).click();
    await page.locator('section').evaluate(s => s.style.height='520px');
    await page.waitForFunction(() => Math.abs(document.querySelector('whiteboard-canvas-card').getBoundingClientRect().bottom - (innerHeight-24)) < 2);
    await open.tap();
    await toolbar.waitFor();
    assert.equal((await page.getByRole('dialog').boundingBox()).height,800);
    assert.ok(await page.locator('#btnHistory').isVisible());
    assert.equal(await ink(),blank);
    await page.mouse.move(400,400); await page.mouse.down(); await page.mouse.move(490,450,{steps:5}); await page.mouse.up();
    const drawn = await ink();
    assert.notEqual(drawn,blank);
    await page.getByRole('button',{name:'Done'}).tap();
    await toolbar.waitFor({state:'hidden'});
    assert.equal(await page.locator('#controlPod').isVisible(),false);
    const previewHeight = (await canvas.boundingBox()).height;
    assert.ok(previewHeight >= 250 && previewHeight <= (await open.boundingBox()).height,
      `Canvas ${previewHeight}px must fit inside the visible preview`);
    await open.press('Enter');
    assert.equal(await ink(),drawn);
    await page.keyboard.press('Escape');
    await open.waitFor();
    // Another device adds ink spanning almost the whole 3200px sheet.
    await page.evaluate(() => {
      const channel = new BroadcastChannel('canvas_card_canvas_studio');
      channel.postMessage({channel:'canvas_studio', clientId:'peer', action:'stroke',
        tool:'pen', color:'#111111', size:12, points:[100,100,3100,3100,3100,3100]});
      channel.close();
    });
    const sheet = page.locator('#sheetContainer');
    const box = await canvas.boundingBox();
    await page.waitForFunction(height => document.querySelector('whiteboard-canvas-card')
      .shadowRoot.getElementById('sheetContainer').getBoundingClientRect().height <= height,box.height);
    const fit = await sheet.boundingBox(), synced = await ink();
    assert.notEqual(synced,drawn);
    assert.ok(fit.height > box.height * .85 && Math.abs(fit.y + fit.height/2 - box.y - box.height/2) < 3);
    const cdp = await page.context().newCDPSession(page);
    const pinch = async (from,to) => {
      const x = box.x + box.width/2, y = box.y + box.height/2;
      for (const [type,r] of [['touchStart',from],['touchMove',to],['touchEnd',0]]) {
        await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:r ? [{x:x-r,y},{x:x+r,y}] : []});
      }
      assert.equal(await toolbar.isVisible(),false);
      assert.equal(await ink(),synced);
    };
    await pinch(35,90);
    assert.ok((await sheet.boundingBox()).width > fit.width*2);
    await pinch(110,25);
    assert.ok(Math.abs((await sheet.boundingBox()).width-fit.width) < 1);
    await open.tap(); await toolbar.waitFor();
    const viewport = await canvas.boundingBox(), editor = await sheet.boundingBox();
    assert.ok(editor.height <= viewport.height + 1 && editor.height >= viewport.height*.9,
      `All ink should fit on open: sheet ${editor.height}, viewport ${viewport.height}`);
    assert.ok(Math.abs(editor.y+editor.height/2-viewport.y-viewport.height/2)<3);
    await page.mouse.move(viewport.x+viewport.width/2,viewport.y+viewport.height/2);
    await page.mouse.wheel(0,-140);
    await page.waitForFunction(h=>document.querySelector('whiteboard-canvas-card').shadowRoot
      .getElementById('sheetContainer').getBoundingClientRect().height>h,editor.height);
    await page.keyboard.press('Escape'); await open.waitFor();
    await page.waitForFunction(h=>Math.abs(document.querySelector('whiteboard-canvas-card').shadowRoot
      .getElementById('sheetContainer').getBoundingClientRect().height-h)<1,fit.height);
    await page.evaluate(() => {
      const other = document.createElement('whiteboard-canvas-card');
      other.setConfig({type:'custom:whiteboard-canvas-card',sync_channel:'other',enable_sync:false});
      document.querySelector('main').replaceChildren(other);
    });
    await toolbar.waitFor();
    assert.equal(await open.count(),0);
    // A cached community card may already be mounted inside HA's shadow DOM.
    await page.goto('http://ha.test/wall-panel');
    await page.addScriptTag({path:process.env.CANVAS_JS});
    await page.evaluate(config => {
      const board = document.createElement(config.type.slice(7));
      board.setConfig({...config,enable_sync:false});
      document.querySelector('main').attachShadow({mode:'open'}).append(board);
    }, canvasConfig);
    await toolbar.waitFor();
    await page.addScriptTag({path:dir+'/wall-canvas.js', type:'module'});
    await open.waitFor();
    assert.equal(await toolbar.isVisible(),false);
    await page.evaluate(() => {
      history.pushState(null,'','/another-dashboard/home');
      const other = document.createElement('whiteboard-canvas-card');
      other.setConfig({sync_channel:'canvas_studio',enable_sync:false});
      document.querySelector('main').shadowRoot.replaceChildren(other);
    });
    await toolbar.waitFor();
    assert.equal(await open.count(),0);
    assert.deepEqual(errors,[]);

    // Actual community card; only the authenticated HA transport is simulated.
    await page.goto('http://ha.test/wall-panel/home');
    await page.addScriptTag({path:process.env.CANVAS_JS});
    await page.addScriptTag({path:dir+'/wall-canvas.js', type:'module'});
    await page.evaluate(config => {
      window.cache = {revision:0,operations:[],baseImage:null};
      window.mountStudio = () => {
        const card = document.createElement('whiteboard-canvas-card');
        card.setConfig(config);
        card.hass = {callWS:async msg => {
          if (msg.domain !== 'shell_command' || msg.type !== 'call_service' || !msg.return_response) throw Error('Bad service');
          if (msg.service === 'whiteboard_load_channel') return {response:{returncode:0,stdout:JSON.stringify(cache)}};
          const data = msg.service_data;
          if (msg.service !== 'whiteboard_save_channel' || data.channel !== 'canvas_studio') throw Error('Bad channel');
          if (data.revision !== cache.revision) return {response:{returncode:2}};
          const b64 = Array.from({length:6}, (_,i) => data['c'+i]).join('');
          const bytes = Uint8Array.from(atob(b64), c=>c.charCodeAt(0));
          cache = {...(b64 ? JSON.parse(new TextDecoder().decode(bytes)) : {operations:[]}),revision:cache.revision+1};
          return {response:{returncode:0}};
        }};
        document.querySelector('main').replaceChildren(card);
        window.studio = card;
      };
      mountStudio();
    },canvasConfig);
    await open.tap();
    await page.mouse.move(400,400); await page.mouse.down(); await page.mouse.move(510,455,{steps:5}); await page.mouse.up();
    await page.getByRole('button',{name:'Done'}).tap();
    await page.waitForFunction(() => cache.revision === 1 && cache.operations.length === 1);
    await page.evaluate(() => mountStudio());
    await page.waitForFunction(() => studio.operations.length === 1);
    await page.evaluate(async () => {
      cache = {revision:2,operations:[],baseImage:null};
      await studio.loadServerChannelCache();
    });
    assert.equal(await page.evaluate(() => studio.operations.length),0);
    await page.evaluate(async () => {
      cache.revision = 3;
      await studio.saveChannelToServer(true);
    });
    await page.getByRole('alert').filter({hasText:/another screen/i}).waitFor();
    assert.equal(await page.evaluate(() => cache.revision),3);
    assert.deepEqual(errors,[]);
  }
  await page.setContent('<main style="width:360px"></main>');
  await page.addScriptTag({path:dir+'/wall-whiteboard.js', type:'module'});
  await page.evaluate(async () => {
    await customElements.whenDefined('wall-whiteboard');
    window.board = {state:'unknown', attributes:{}};
    window.mount = () => {
      const card = document.createElement('wall-whiteboard');
      card.setConfig({type:'custom:wall-whiteboard'});
      document.querySelector('main').replaceChildren(card);
      window.refresh = () => card.hass = {states:{'sensor.wall_panel_board':window.board,
        'input_text.wall_panel_note':{state:'Existing note'}}, callWS: async msg => {
        if (msg.type !== 'call_service' || msg.domain !== 'script' || msg.service !== 'wall_panel_save' ||
            msg.service_data.previous !== window.board.state || window.offline) throw Error('Save failed');
        if (window.conflict) return {response:{saved:false}};
        window.board = {state:'saved', attributes:{board:msg.service_data.board}};
        window.refresh();
        return msg.return_response && {response:{saved:true}};
      }};
      window.refresh();
    };
    window.mount();
  });
  const preview = page.getByRole('button',{name:/whiteboard/i});
  const note = page.getByRole('textbox');
  assert.match(await preview.innerText(), /Existing note/);
  assert.equal(await note.count(), 0);
  await preview.tap();
  await note.fill('Bring milk <b>today</b>');
  await page.getByRole('button',{name:'Cancel'}).click();
  assert.match(await preview.innerText(), /Existing note/);
  await preview.tap();
  await note.fill('Bring milk <b>today</b>');
  const ink = page.locator('dialog svg');
  const {x,y} = await ink.boundingBox();
  const input = await page.context().newCDPSession(page);
  for (const [i,type] of ['mousePressed','mouseMoved','mouseReleased'].entries()) {
    await input.send('Input.dispatchMouseEvent',{type, pointerType:'pen', button:'left',
      buttons:i === 2 ? 0 : 1, x:x+20+i*60, y:y+30+i*20});
  }
  for (const [i,type] of ['touchStart','touchMove','touchEnd'].entries()) {
    await input.send('Input.dispatchTouchEvent',{type,
      touchPoints:i === 2 ? [] : [{x:x+80+i*80, y:y+130+i*50}]});
  }
  assert.equal(await ink.locator('path').count(), 2);
  for (const stroke of await ink.locator('path').all()) {
    const length = await stroke.evaluate(element => element.getTotalLength());
    assert.ok(length > 40, 'pen and touch gestures must leave visible lines');
  }
  await page.getByRole('button',{name:'Undo'}).click();
  assert.equal(await ink.locator('path').count(), 1);
  const save = page.getByRole('button',{name:'Save'});
  await page.evaluate(() => window.offline = true);
  await save.click();
  await page.getByRole('alert').waitFor();
  assert.equal(await note.inputValue(), 'Bring milk <b>today</b>');
  await page.evaluate(() => {window.offline = false; window.conflict = true});
  await save.click();
  assert.equal(await note.inputValue(), 'Bring milk <b>today</b>');
  assert.equal(await note.isVisible(), true);
  await page.evaluate(() => window.conflict = false);
  await save.click();
  await page.locator('dialog').waitFor({state:'hidden'});
  await page.evaluate(() => window.mount());
  assert.match(await preview.innerText(), /Bring milk <b>today<\/b>/);
  assert.equal(await preview.locator('svg path').count(), 1);
  await preview.tap();
  await note.fill('Unsaved draft');
  await page.evaluate(() => {window.board.state='other-user'; window.refresh()});
  await save.click();
  assert.match(await page.getByRole('alert').innerText(), /changed/);
  assert.equal(await note.inputValue(), 'Unsaved draft');
});
