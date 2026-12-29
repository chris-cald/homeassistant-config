// Run from the repo root with Playwright on NODE_PATH and tsc on PATH.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { chromium } = require('playwright');

const test = require('node:test');
const {views,kiosk_mode} = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e',
  'puts YAML.safe_load(File.read(ARGV[0]), aliases: true).to_json',
  'dashboards/wall-panel.yaml']));
const [home] = views;
const find = type => home.sections.flatMap(s => s.cards).find(c => c.type === type);

test('Home keeps one agenda, board and weather layout for every room', () => {
  assert.equal(home.path, 'home');
  assert.equal(home.type, 'sections');
  assert.deepEqual(kiosk_mode.user_settings,[{users:['Argyle'],hide_dialog_header_history:true}]);
  assert.equal(find('custom:whiteboard-canvas-card').grid_options.rows,'auto');
  assert.equal(home.sections[1].column_span,home.max_columns-1);
  assert.deepEqual(views.filter(v=>!v.subview).map(v=>v.path),['home']);
  assert.equal(find('custom:whiteboard-canvas-card').sync_channel, 'canvas_studio');
  assert.equal(find('custom:whiteboard-canvas-card').enable_sync, true);
  assert.equal(find('weather-forecast').forecast_slots, 24);
  assert.equal(find('weather-forecast').entity, 'weather.exterior_pirate_weather');
  assert.equal(find('custom:auto-entities'), undefined, 'person and car filters belong in the agenda only');
  assert.equal(find('markdown'), undefined);
  const calendar = find('custom:calendar-card-pro');
  assert.equal(calendar.view, 'column');
  for (const mode of ['column', 'list']) {
    const agenda = {...calendar, ...calendar[mode]};
    assert.equal(agenda.days_to_show, 3);
    assert.equal(agenda.show_empty_days, true);
    assert.equal(agenda.show_past_events, true);
  }
  assert.equal(calendar.config_version,7);
  assert.deepEqual([...new Set(calendar.profiles.flatMap(p=>p.calendars.map(c=>c.entity)))],['calendar.family']);
  assert.equal(calendar.title, undefined);
  assert.equal(calendar.profiles[0].todo_lists[0].entity, 'todo.reminders');
  assert.equal(calendar.todos.assignees,false);
  const lab=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e',
    'puts YAML.safe_load(File.read("dashboards/wall-lab.yaml"),aliases:true)["views"][0]["sections"][1]["cards"][0].to_json']));
  assert.deepEqual(lab.profiles,calendar.profiles);
  assert.equal(calendar.tap_action.action, 'overlay');
  assert.equal(calendar.overlay.view, 'month');
  assert.equal(calendar.hold_action.action, 'add-event');
});

test('room badges target UI light groups without competing YAML definitions', () => {
  const rooms=find('custom:wall-room').rooms;
  assert.equal(rooms['Dining Room'].light,'light.dining_room_group');
  const groups=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e',`
    groups=YAML.safe_load(File.read('migrations/room_lights.yaml'))
    groups.each_key do |id|
      room=id.delete_prefix('light.').delete_suffix('_group')
      pkg=YAML.safe_load(File.read("packages/rooms/#{room}.yaml")).values.first
      abort id if pkg.dig('homeassistant','customize',id) || Array(pkg['light']).any? { |l| %w[group template].include?(l['platform']) }
    end
    puts groups.to_json`]));
  assert.deepEqual(Object.values(rooms).map(r=>r.light).sort(),[...Object.keys(groups),'light.second_floor_landing_group'].sort());
  assert.deepEqual(groups['light.dining_room_group'].members,['light.dining_room_chandelier','light.dining_room_lamps']);
});

test('room switching is local and selects only visible area players without remounting the dashboard', async t => {
  const dir = mkdtempSync(tmpdir()+'/wall-room-');
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  execFileSync('tsc',['--strict','--target','ES2022','--outDir',dir,'dashboards/wall-music.ts'],{stdio:'inherit'});
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({hasTouch:true});
  p.setDefaultTimeout(3000);
  await p.route('http://ha.test/**',r=>r.fulfill({body:'<body></body>',contentType:'text/html'}));
  const configs = home.sections.flatMap(s=>s.cards).filter(c=>c.type==='custom:wall-room');
  assert.equal(configs.length,2);
  async function mount(path='wall-panel',cards=configs) {
    await p.goto(`http://ha.test/${path}/home`);
    await p.evaluate(()=>{
      window.addEventListener('show-dialog',()=>calls.push('native'));
      customElements.define('dialog-media-player-browse',class extends HTMLElement {
        async showDialog(params){
          this.setAttribute('role','dialog');
          let api;
          this.dispatchEvent(Object.assign(new Event('context-request',{bubbles:true}),{context:'hassApi',callback:value=>{api=value}}));
          const {children}=await api.callWS({type:'media_player/browse_media',entity_id:params.entityId,...params.navigateIds.at(-1)});
          const folder=children.find(c=>c.title==='Playlists');
          const {children:[item]}=await api.callWS({type:'media_player/browse_media',entity_id:params.entityId,media_content_id:folder.media_content_id});
          const button=document.createElement('button');button.textContent=item.title;button.onclick=()=>params.mediaPickedCallback({item});this.append(button);
        }
        closeDialog(){this.dispatchEvent(new Event('dialog-closed'))}
      });
      window.loadCardHelpers=async()=>({createCardElement(config){
        const el=document.createElement('test-'+config.type);
        el.config=config;
        el.style.display='block';
        el.textContent=config.heading || config.entity;
        if(config.type==='media-control'){
          const root=el.attachShadow({mode:'open'});
          root.innerHTML='<div class="top-info"><div><button class="more-info"></button></div></div><div class="end"><button class="browse-media">Browse</button></div>';
          root.querySelector('.browse-media').onclick=()=>el.dispatchEvent(new CustomEvent('show-dialog',{bubbles:true,detail:{
            dialogTag:'dialog-media-player-browse',dialogImport:async()=>{},dialogParams:{entityId:config.entity,action:'play'}
          }}));
        }
        el.onclick=()=>el.dispatchEvent(new CustomEvent('ll-custom',{bubbles:true,composed:true,detail:config.tap_action}));
        return el;
      }});
    });
    await p.addScriptTag({path:dir+'/wall-music.js',type:'module'});
    await p.evaluate(async configs=>{
      await customElements.whenDefined('wall-room');
      const entities={
        'media_player.kitchen_media':{area_id:'k',platform:'custom_universal_media_player'},
        'media_player.amp':{area_id:'f',platform:'dlna_dmr'},
        'media_player.family_room_media':{area_id:'f',platform:'custom_universal_media_player'},
        'media_player.child':{area_id:'d',hidden:true},
        'media_player.echo':{device_id:'speaker'},
        'media_player.override':{device_id:'speaker',area_id:'d',hidden:true},
      };
      window.hass={entities,devices:{speaker:{area_id:'l'}},states:Object.fromEntries(Object.keys(entities).map(k=>[k,{state:'idle'}])),
        areas:{k:{name:'Kitchen',area_id:'k',icon:'mdi:stove'},f:{name:'Family Room',area_id:'f'},
          l:{name:'Living Room',area_id:'l'},d:{name:'Dining Room',area_id:'d'},u:{name:'Upstairs Hall',area_id:'u',icon:'mdi:stairs-up'}}};
      hass.states['input_select.kitchen_target']={state:'Tablet'};
      window.calls=[];
      hass.callWS=async req=>{
        calls.push(req);
        if(req.type==='config/entity_registry/get')return {platform:'music_assistant',config_entry_id:'test'};
        if(req.service==='get_library')return {response:{items:[{name:req.service_data.username+' mix',uri:'library://playlist/1',media_type:'playlist'}]}};
      };
      for(const cfg of configs){const card=document.createElement('wall-room');card.setConfig(cfg);card.hass=hass;document.body.append(card)}
    },cards);
  }
  await mount();
  const heading=p.locator('test-heading'), media=p.locator('test-media-control');
  const switchTo=async name=>{
    await heading.tap();
    const picker=p.getByRole('dialog');
    assert.equal(await picker.getByRole('button').count(),10);
    await picker.getByRole('button',{name,exact:true}).tap();
    assert.equal(await heading.textContent(),name);
  };
  assert.equal(await media.textContent(),'media_player.kitchen_media');
  const profile=p.getByLabel('Music profile',{exact:true});
  const browse=media.getByRole('button',{name:'Browse'});
  await browse.tap();
  assert.deepEqual(await p.evaluate(()=>calls),['native']);
  await profile.selectOption('melanie');
  assert.equal(await media.locator('.end > .wall-profile + .browse-media').count(),1);
  assert.equal(await p.getByRole('dialog').count(),0);
  assert.deepEqual(await p.evaluate(()=>calls),['native'],'choosing a name must not browse or play');
  await mount();
  assert.equal(await profile.inputValue(),'melanie');
  await p.evaluate(()=>{
    customElements.define('more-info-media_player',class extends HTMLElement {
      stateObj={entity_id:'media_player.kitchen_media'};
      hass=window.hass;
      addController(c){this.controller=c}
      removeController(){}
    });
    window.info=['home-assistant','ha-more-info-dialog','ha-more-info-info','more-info-content','more-info-media_player'].reduce((parent,tag)=>{
      const el=document.createElement(tag);el.attachShadow({mode:'open'});(parent.shadowRoot||parent).append(el);return el;
    },document.body);
    info.shadowRoot.innerHTML='<div class="controls-row" style="display:flex"><button id="media-control-row-button-browse_media">Browse</button></div>';
    info.addEventListener('context-request',e=>{
      if(e.context!=='states'||!e.subscribe)return;
      window.updateSpeaker=e.callback;
      e.callback(hass.states,()=>{delete window.updateSpeaker});
    });
    hass.states['input_select.kitchen_target'].attributes={options:['Tablet','Echo Show']};
    window.dispatchEvent(new CustomEvent('hass-more-info',{detail:{entityId:info.stateObj.entity_id}}));
  });
  const info=p.locator('more-info-media_player'),speaker=info.getByLabel('Speaker',{exact:true});
  await speaker.waitFor();
  assert.deepEqual(await info.locator('label span').allTextContents(),['Tablet','Melanie']);
  const boxes=()=>info.locator('label').evaluateAll(labels=>labels.map(l=>l.getBoundingClientRect().top));
  const [a,b]=await boxes();assert.equal(a,b);
  const nativeBrowse=info.getByRole('button',{name:'Browse'});
  const button=await nativeBrowse.boundingBox(),profileBox=await info.locator('.wall-profile').boundingBox();
  assert.ok(Math.abs(button.y+button.height/2-b-22)<3 && button.x>=profileBox.x+profileBox.width,'native Browse follows the two selectors');
  await info.evaluate(el=>el.style.cssText='display:block;width:155px');
  const [c,d]=await boxes();assert.ok(d>c);
  await speaker.selectOption('Echo Show');
  assert.deepEqual(await p.evaluate(()=>calls.splice(0)),[{type:'call_service',domain:'input_select',service:'select_option',target:{entity_id:'input_select.kitchen_target'},service_data:{option:'Echo Show'}}]);
  await p.evaluate(()=>{hass.states['input_select.kitchen_target'].state='Echo Show';updateSpeaker(hass.states)});
  assert.equal(await info.locator('.wall-target span').textContent(),'Echo Show');
  assert.equal(await info.locator('.wall-profile:visible').count(),0);
  await p.evaluate(()=>{hass.states['input_select.kitchen_target'].state='Tablet';info.controller.hostDisconnected();document.querySelector('home-assistant').remove()});
  assert.equal(await p.evaluate(()=>typeof window.updateSpeaker),'undefined');
  await browse.tap();
  assert.equal(await p.getByRole('dialog').getByRole('combobox').count(),0);
  await p.locator('dialog-media-player-browse').getByText('melanie mix').tap();
  assert.equal(await p.evaluate(()=>calls.includes('native')),false);
  const play=await p.evaluate(()=>calls.find(c=>c.service==='play_media'));
  assert.equal(play.target.entity_id,'media_player.kitchen_kitchen_panel_media_player_2');
  assert.equal(play.service_data.username,'melanie');
  assert.equal(play.service_data.media_id,'library://playlist/1');
  assert.equal(await p.evaluate(()=>calls.find(c=>c.service==='get_library').service_data.username),'melanie');
  await profile.selectOption('');
  await browse.tap();
  assert.equal(await p.evaluate(()=>calls.at(-1)),'native');
  await profile.selectOption('chris');
  await browse.tap();
  await p.getByText('chris mix').waitFor();
  const leaked=await p.locator('dialog-media-player-browse').evaluate(dialog=>{
    let closed=false;
    document.addEventListener('closed',()=>{closed=true},{once:true});
    dialog.dispatchEvent(new Event('closed',{bubbles:true,composed:true}));
    return closed;
  });
  assert.equal(leaked,false,'closing Browse must not close More Info');
  await p.evaluate(()=>{hass.states['input_select.kitchen_target']={state:'Echo Show'};for(const card of document.querySelectorAll('wall-room'))card.hass=hass});
  assert.equal(await p.locator('.wall-profile:visible').count(),0);
  assert.equal(await p.getByRole('dialog').count(),0);
  await browse.tap();
  assert.equal(await p.evaluate(()=>calls.at(-1)),'native');
  const icon=()=>heading.evaluate(e=>e.config.icon);
  assert.equal(await icon(),'mdi:stove');
  await p.evaluate(()=>{
    window.hass={...hass,areas:{...hass.areas,k:{...hass.areas.k,icon:'mdi:fridge'}}};
    for(const card of document.querySelectorAll('wall-room'))card.hass=hass;
  });
  assert.equal(await icon(),'mdi:fridge');
  await p.evaluate(()=>{
    hass.states['light.kitchen_group']={state:'on'};
    hass.states['media_player.echo'].state='playing';
    hass.states['media_player.amp'].state='paused';
    for(const [key,loc,device_class,state] of [['seat','k','occupancy','off'],['second','k','occupancy','on'],['hall','u','motion','on'],['pir','k','motion','on'],['none',undefined,'presence','on']]){
      hass.entities['binary_sensor.'+key]={area_id:loc};
      hass.states['binary_sensor.'+key]={state,attributes:{device_class}};
    }
  });
  await heading.tap();
  const dialog=p.getByRole('dialog',{name:'Choose a room'});
  await dialog.getByText('Choose a room').tap();
  assert.ok(await dialog.isVisible());
  await p.touchscreen.tap(4,4);
  assert.equal(await dialog.count(),0);
  assert.equal(await heading.textContent(),'Kitchen');
  await heading.tap();await p.mouse.click(4,4);
  assert.equal(await dialog.count(),0);
  assert.equal(await heading.textContent(),'Kitchen');
  await heading.tap();
  const status=name=>p.getByRole('dialog').getByRole('button',{name,exact:true}).getAttribute('aria-description');
  assert.equal(await status('Kitchen'),'Lights on, Occupied');
  assert.equal(await status('Living Room'),'Media playing');
  assert.equal(await status('Upstairs Hall'),'Motion detected');
  assert.equal(await status('Family Room'),null);
  assert.equal(await status('Foyer'),null);
  assert.equal(await p.getByRole('dialog').locator('ha-icon').count(),4);
  await p.evaluate(()=>{
    hass.states['light.kitchen_group'].state='unavailable';
    hass.states['binary_sensor.second'].state='off';
    hass.states['media_player.echo'].state='idle';
    for(const card of document.querySelectorAll('wall-room'))card.hass=hass;
  });
  assert.equal(await status('Kitchen'),null,'motion does not override occupancy');
  assert.equal(await status('Living Room'),null);
  await p.getByRole('button',{name:'Cancel'}).tap();
  await switchTo('Family Room');
  assert.equal(await icon(),'mdi:home-outline');
  assert.equal(await media.textContent(),'media_player.family_room_media');
  assert.equal(await p.locator('.wall-profile').count(),0);
  const [light,climate,camera]=await heading.evaluate(e=>e.config.badges);
  assert.equal(light.entity,'light.family_room_group');assert.equal(light.tap_action.action,'toggle');assert.equal(light.hold_action.action,'more-info');
  assert.equal(climate.entity,'climate.downstairs_2');assert.equal(camera.tap_action.wall_cameras,true);
  await p.evaluate(()=>{
    const {['media_player.family_room_media']:removed,...states}=hass.states;
    for(const card of document.querySelectorAll('wall-room'))card.hass={...hass,states};
  });
  assert.equal(await media.textContent(),'media_player.amp');
  await p.evaluate(()=>{for(const card of document.querySelectorAll('wall-room'))card.hass=hass});
  assert.equal(await media.textContent(),'media_player.family_room_media');
  await switchTo('Dining Room');assert.equal(await media.count(),0);
  await mount();assert.equal(await heading.textContent(),'Dining Room');assert.equal(await media.count(),0);
  await switchTo('Living Room');assert.equal(await media.textContent(),'media_player.echo');
  await mount();assert.equal(await media.textContent(),'media_player.echo');
  await p.evaluate(()=>{for(const card of document.querySelectorAll('wall-room'))card.hass={...hass,entities:{...hass.entities,'media_player.echo':{device_id:'speaker',hidden:true}}}});
  assert.equal(await media.count(),0);
  await switchTo('Upstairs Hall');assert.equal(await heading.evaluate(e=>e.config.badges[1].entity),'climate.upstairs');
  assert.equal(await icon(),'mdi:stairs-up');
  await switchTo('Master Bedroom');assert.equal(await heading.evaluate(e=>e.config.badges[1].entity),'climate.master_suite');

  const lab=JSON.parse(execFileSync('ruby',['-ryaml','-rjson','-e',
    'puts YAML.safe_load(File.read("dashboards/wall-lab.yaml"), aliases:true)["views"].first.to_json']));
  const cards=lab.sections.flatMap(s=>s.cards);
  assert.deepEqual(cards.find(c=>c.type==='custom:whiteboard-canvas-card'),find('custom:whiteboard-canvas-card'));
  const slots=cards.filter(c=>c.type==='custom:wall-room');
  await mount('wall-lab',slots);
  assert.equal(await heading.textContent(),'Kitchen');
  await switchTo('Family Room');
  await mount('wall-lab',slots);
  assert.equal(await media.textContent(),'media_player.family_room_media');
  await p.evaluate(()=>{
    hass.states['light.family_room_group']={state:'on',attributes:{entity_id:['light.lamp','light.table'],supported_color_modes:['brightness']}};
    hass.states['light.lamp']={state:'off',attributes:{supported_color_modes:['rgb']}};
    hass.states['light.table']={state:'on',attributes:{supported_color_modes:['onoff']}};
    hass.states['input_select.family_room_target']={state:'Theater'};
    hass.states['media_player.family_room_media'].attributes={source_list:['TV Audio','Apple TV']};
    hass.states['climate.downstairs_2']={state:'heat'};
  });
  await p.getByRole('button',{name:'Controls'}).tap();
  const controls=p.locator('ha-dialog');
  assert.deepEqual(await controls.locator('test-custom\\:bubble-card').evaluateAll(cards=>cards.map(c=>[c.config.entity,c.config.button_type||c.config.card_type])),[
    ['light.family_room_group','slider'],['light.lamp','slider'],['light.table','switch'],
    ['climate.downstairs_2','climate'],['input_select.family_room_target','select'],['media_player.family_room_media','select']]);
  assert.deepEqual(await p.evaluate(()=>calls),[]);
  await controls.evaluate(d=>d.dispatchEvent(new Event('closed')));
  assert.equal(await controls.count(),0);
  await mount();assert.equal(await heading.textContent(),'Master Bedroom');
  assert.equal(await p.getByRole('button',{name:'Controls'}).count(),0);
});

test('room media and shared whiteboard', async t => {
  const canvasConfig = find('custom:whiteboard-canvas-card');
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
    await page.goto('http://ha.test/wall-lab/home');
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
