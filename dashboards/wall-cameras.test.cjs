// As for wall-panel.test.cjs, run with Playwright on NODE_PATH and CANVAS_JS set.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {before, test} = require('node:test');
const {chromium} = require('playwright');

let browser, dir;
before(async t => {
  dir = mkdtempSync(tmpdir()+'/wall-cameras-');
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  execFileSync('tsc', ['--strict','--target','ES2022','--outDir',dir,
    'dashboards/wall-canvas.ts','dashboards/wall-cameras.ts'], {stdio:'inherit'});
  browser = await chromium.launch();
  t.after(() => browser.close());
});

async function panel(t, path='/wall-panel/home', installed=false) {
  const page = await browser.newPage({hasTouch:true});
  page.setDefaultTimeout(2000);
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('http://ha.test/**', route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/wall-cameras.js') {
      let body = readFileSync(dir+pathname,'utf8');
      // Synthetic detector signals exercise priority without enabling unverified entities at home.
      if (!installed) body += `\n['front_door','kitchen_door','driveway'].forEach((key,i) => Object.assign(cameras[i], {
        id:'camera.example_'+key, bell:'event.example_'+key+'_doorbell',
        motion:'binary_sensor.example_'+key+'_motion', objects:'event.example_'+key+'_object_detected', vehicle:i===2?'car':''
      }));`;
      return route.fulfill({body,contentType:'text/javascript'});
    }
    if (pathname.startsWith('/api/')) {
      requests.push(route.request().url().slice('http://ha.test'.length));
      return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>'});
    }
    return route.fulfill({contentType:'text/html',body:'<style>ha-card{display:block}main{width:500px;margin-top:400px}</style><main></main>'});
  });
  await page.clock.install({time: new Date('2026-06-01T12:00:00Z')});
  await page.goto('http://ha.test'+path);
  await page.addScriptTag({path:process.env.CANVAS_JS});
  await page.addScriptTag({path:dir+'/wall-canvas.js', type:'module'});
  await page.evaluate(() => {
    const card = document.createElement('whiteboard-canvas-card');
    card.setConfig({sync_channel:'canvas_studio',enable_sync:false,hide_header:true});
    document.querySelector('main').attachShadow({mode:'open'}).append(card);
    window.bell = 'event.example_front_door_doorbell';
    window.stamp = (age=0) => new Date(Date.now()-age).toISOString();
    const states = {[bell]:{state:stamp(),attributes:{event_type:'ring'}}};
    window.ring = (age=0, connected=true, event_type='ring') =>
      update({[bell]:{state:stamp(age),attributes:{event_type}}},connected);
    window.detect = (event_type,camera,age=0) => update({[`event.example_${camera}_object_detected`]:{
      state:stamp(age),attributes:{event_type}
    }});
    window.motion = (camera,state='on',age=0) => update({[`binary_sensor.example_${camera}_motion`]:{
      state,last_changed:stamp(age),attributes:{}
    }});
    for (const camera of ['front_door','kitchen_door','driveway']) {
      const id = `camera.example_${camera}`;
      states[id] = {state:'idle',attributes:{entity_picture:`/api/camera_proxy/${id}?private=ignored`}};
      states[`event.example_${camera}_object_detected`] = {state:'unknown',attributes:{}};
      states[`binary_sensor.example_${camera}_motion`] = {state:'off',last_changed:stamp(),attributes:{}};
    }
    window.update = (changes={}, connected=true) => {
      Object.assign(states, changes);
      card.hass = {connected, states:{...states}, callApiRaw:(method,path) => fetch('/api/'+path,{method})};
    };
    update();
  });
  await page.locator('#wall-edit').waitFor();
  assert.equal(await page.locator('wall-cameras').count(),1);
  await page.addScriptTag({url:'http://ha.test/wall-cameras.js',type:'module'});
  await page.evaluate(async () => { await customElements.whenDefined('wall-cameras'); update(); });
  assert.equal(await page.locator('wall-cameras #open').count(),0);
  const open = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('ll-custom',
    {detail:{action:'fire-dom-event',wall_cameras:true}})));
  return {page, requests, open,
    edit:page.getByRole('button',{name:'Edit Canvas Studio'}), cameras:page.locator('wall-cameras')};
}

test('Blue Iris motion and Scrypted rings show the matching Blue Iris camera', async t => {
  const {page,cameras,requests} = await panel(t,'/wall-panel/home',true);
  for (const [id,name,bell] of [
    ['argyle_front_doorbell','Front door','event.kitchen_doorbird_d101s_doorbell'],
    ['argyle_kitchen_doorbell','Kitchen door','event.foyer_doorbird_d101s_doorbell'],
    ['argyle_driveway_overview','Driveway',null]
  ]) {
    await page.evaluate(([id,bell]) => update({
      ['camera.'+id]:{state:'idle',attributes:{}},
      ...(bell && {[bell]:{state:'unknown',attributes:{}}}),
      ['binary_sensor.'+id+'_motion']:{state:'off',last_changed:stamp(),attributes:{}}
    }),[id,bell]);
    await page.clock.fastForward(1000);
    await page.evaluate(id => update({['binary_sensor.'+id+'_motion']:{state:'on',last_changed:stamp(),attributes:{}}}),id);
    await cameras.getByRole('img',{name}).waitFor();
    assert.equal(requests.at(-1),'/api/camera_proxy/camera.'+id);
    if (bell) {
      await page.clock.fastForward(1000);
      await page.evaluate(bell => update({[bell]:{state:stamp(),attributes:{event_type:'ring'}}}),bell);
      await cameras.getByText('Doorbell · '+name+' · Snapshot').waitFor();
      await cameras.getByRole('img',{name}).waitFor();
      assert.equal(requests.at(-1),'/api/camera_proxy/camera.'+id);
    }
    await page.clock.fastForward(61000);
  }
});

test('camera overview expands any snapshot and returns without fetching again', async t => {
  const {page,requests,open,edit,cameras} = await panel(t);
  await page.setViewportSize({width:1280,height:800});
  assert.deepEqual(requests, []);
  await open();
  const viewer = cameras.getByRole('dialog');
  const names = ['Front door','Kitchen door','Driveway'];
  const chip = name => viewer.getByRole('button',{name,exact:true});
  const image = name => viewer.getByRole('img',{name});
  for (const name of names) await image(name).waitFor();
  const frame = await viewer.boundingBox();
  const tiles = await Promise.all(names.map(name => image(name).boundingBox()));
  assert.ok(tiles[0].width > tiles[1].width && tiles[0].width > tiles[2].width,'Front door is primary');
  assert.equal(await chip('All').getAttribute('aria-pressed'),'true');
  await image('Driveway').tap();
  assert.equal(await chip('Driveway').getAttribute('aria-pressed'),'true');
  for (const name of names) {
    await chip(name).tap();
    assert.equal(await chip(name).getAttribute('aria-pressed'),'true');
    assert.equal(await viewer.getByRole('button',{pressed:true}).count(),1);
    assert.equal(await viewer.getByRole('img').count(),1);
    assert.match(await image(name).getAttribute('src'),/^blob:/);
    assert.ok((await image(name).boundingBox()).width > tiles[0].width);
    assert.deepEqual(await viewer.boundingBox(),frame);
  }
  await chip('All').tap();
  assert.equal(await viewer.getByRole('img').count(),3);
  assert.deepEqual(await viewer.boundingBox(),frame);
  await page.clock.fastForward(30000);
  assert.deepEqual(requests.slice().sort(),['driveway','front_door','kitchen_door'].map(k=>'/api/camera_proxy/camera.example_'+k));
  await page.keyboard.press('Escape');
  await page.evaluate(() => update({'camera.example_kitchen_door':{state:'unavailable',attributes:{}}}));
  await open();
  await viewer.getByText('Snapshot unavailable').waitFor();
  await viewer.getByRole('img',{name:'Driveway'}).waitFor();
  await viewer.getByRole('img',{name:'Front door'}).waitFor();
  assert.equal(requests.length,5);
  await page.keyboard.press('Escape');
  await edit.tap();
  await open();
  assert.equal(await viewer.isVisible(),false);
  await page.getByRole('button',{name:'Done'}).tap();
});

test('Scrypted ring needs a fresh edge; token churn, reconnect, stale or unrelated events do not count', async t => {
  const {page,requests,cameras,edit} = await panel(t);
  await page.clock.fastForward(90000);
  await page.evaluate(() => {
    update({'camera.example_front_door':{state:'idle',last_updated:stamp(),attributes:{entity_picture:'ignored'}}});
    ring(11000);
    ring(3000,false);
    ring(2000); // first connected sample
    ring(1000); // predates reconnect
  });
  await page.clock.fastForward(2000);
  await page.evaluate(() => {
    const state = stamp(1000);
    update({[bell]:{state,attributes:{event_type:'press'}}});
    update({[bell]:{state,attributes:{event_type:'ring'}}}); // only the attributes changed
    update({[bell]:{state:'unavailable',attributes:{}}});
    ring(600);
    update();
  });
  const bell = cameras.getByRole('button',{name:/Doorbell.*Front door.*Snapshot/i});
  assert.equal(await bell.count(),0);
  assert.deepEqual(requests,[]);
  await page.clock.fastForward(5000);
  await page.evaluate(() => ring(2000));
  await bell.waitFor();
  assert.equal(await cameras.getByRole('dialog').count(),0,'never auto-open');
  await bell.tap();
  const viewer = cameras.getByRole('dialog');
  await viewer.getByRole('img',{name:'Front door'}).waitFor();
  assert.equal(await viewer.getByRole('img').count(),1);
  assert.ok(requests.every(path=>path.endsWith('camera.example_front_door')));
  assert.equal(await viewer.getByRole('button',{name:'Front door',exact:true}).getAttribute('aria-pressed'),'true');
  await viewer.getByRole('button',{name:'All',exact:true}).tap();
  await viewer.getByRole('img',{name:'Kitchen door'}).waitFor();
  await viewer.getByRole('img',{name:'Driveway'}).waitFor();
  await page.clock.fastForward(55000);
  await page.evaluate(() => ring());
  assert.equal(await cameras.getByRole('dialog').isVisible(),true);
  await page.clock.fastForward(3100);
  assert.equal(await cameras.getByRole('dialog').isVisible(),false);
  assert.equal(await bell.count(),0,'repeats cannot extend absolute expiry');
  await edit.tap();
  await page.getByRole('button',{name:'Done'}).waitFor();
});

test('Scrypted motion < driveway car < person < doorbell; no stale fallback', async t => {
  const {page,cameras,requests,edit} = await panel(t,'/wall-panel');
  const preview = name => cameras.getByRole('button',{name});
  const event = async (kind,camera) => {
    await page.clock.fastForward(1000);
    await page.evaluate(([kind,camera]) => kind === 'motion' ? motion(camera) : detect(kind,camera),[kind,camera]);
  };
  await event('car','front_door');
  await event('person','other');
  await event('unverified','driveway');
  await page.evaluate(() => {
    window.future = {state:stamp(-200),attributes:{event_type:'person'}};
    update({'event.example_driveway_object_detected':future});
    detect('person','driveway',-300);
    update({'event.example_driveway_object_detected':{state:'unknown',attributes:{}}});
  });
  await page.clock.fastForward(500);
  await page.evaluate(() => update({'event.example_driveway_object_detected':future}));
  assert.equal(await cameras.getByRole('button',{name:/Dismiss camera/}).count(),0);
  assert.deepEqual(requests,[]);
  await event('motion','kitchen_door');
  const motion = preview(/Motion · Kitchen door/);
  await motion.waitFor();
  assert.ok((await motion.boundingBox()).width < (await edit.boundingBox()).width * .7);
  await event('car','driveway');
  await preview(/Vehicle · Driveway/).waitFor();
  await event('motion','front_door');
  assert.equal(await preview(/Vehicle · Driveway/).isVisible(),true);
  await event('person','front_door');
  await preview(/Person · Front door/).waitFor();
  await page.evaluate(() => ring());
  await event('person','kitchen_door');
  await preview(/Doorbell · Front door/).waitFor();
  await preview(/Dismiss camera/).tap();
  await event('motion','driveway');
  assert.equal(await cameras.getByRole('img').count(),0);
  await page.clock.fastForward(60000);
  await page.evaluate(() => update());
  assert.equal(await cameras.getByRole('img').count(),0);
  await page.evaluate(() => motion('driveway','off'));
  for (const [kind,seconds] of [['motion',15],['car',20],['person',30]]) {
    await event(kind,'driveway');
    await cameras.getByRole('img',{name:'Driveway'}).waitFor();
    await page.clock.fastForward((seconds-1)*1000);
    assert.equal(await cameras.getByRole('img',{name:'Driveway'}).isVisible(),true);
    await page.clock.fastForward(1100);
    assert.equal(await cameras.getByRole('img').count(),0);
  }
});

test('only a fresh motion rising edge with an available camera can interrupt', async t => {
  const {page,cameras,requests} = await panel(t);
  await page.clock.fastForward(25000);
  await page.evaluate(() => {
    motion('kitchen_door','on',11000);
    motion('kitchen_door','on');
    motion('driveway','unavailable');
    motion('driveway','on');
    motion('driveway','unknown');
    motion('driveway','on');
    motion('front_door','off',200);
    motion('front_door','on',500); // older than the preceding off
    update({'camera.example_front_door':{state:'unavailable',attributes:{}}});
    ring();
    update({'camera.example_front_door':{state:'idle',attributes:{}}});
  });
  assert.equal(await cameras.getByRole('button',{name:/Dismiss camera/}).count(),0);
  assert.deepEqual(requests,[]);
  await page.clock.fastForward(1000);
  await page.evaluate(() => motion('front_door')); // rejected older on must not swallow this edge
  await cameras.getByRole('img',{name:'Front door'}).waitFor();
  await page.evaluate(() => update({},false));
  assert.equal(await cameras.getByRole('img').count(),0);
  await page.clock.fastForward(16000);
  await page.evaluate(() => { ring(); update(); });
  assert.equal(await cameras.getByRole('button',{name:/Dismiss camera/}).count(),0);
});

test('nested dialogs, popovers and active inputs suppress rather than defer events', async t => {
  const {page,cameras,requests} = await panel(t);
  await page.clock.fastForward(10000);
  await page.evaluate(() => {
    const root = document.body.appendChild(document.createElement('section')).attachShadow({mode:'open'});
    root.innerHTML = '<dialog>Draft</dialog><div popover>Menu</div><ha-dialog></ha-dialog><input><div contenteditable></div>';
    const [dialog,popover,ha,input,draft] = root.children;
    dialog.showModal();
    ring(4000);
    dialog.close();
    popover.showPopover();
    ring(3000);
    popover.hidePopover();
    ha.setAttribute('open','');
    ring(2000);
    ha.removeAttribute('open');
    input.focus();
    ring(1000);
    draft.focus();
    ring(500);
    draft.blur();
    update();
  });
  assert.equal(await cameras.getByRole('button',{name:/Dismiss camera/}).count(),0);
  assert.deepEqual(requests,[]);
  await page.clock.fastForward(7000);
  await page.evaluate(() => update());
  assert.deepEqual(requests,[]);
  await page.evaluate(() => ring());
  await cameras.getByRole('img',{name:'Front door'}).waitFor();
});

test('a held gesture and a recent touch suppress even delayed rings', async t => {
  const {page,cameras,requests,edit} = await panel(t);
  const point = await edit.boundingBox();
  await page.mouse.move(point.x+30,point.y+20);
  await page.mouse.down();
  await page.clock.fastForward(9000);
  await page.evaluate(() => ring());
  await page.mouse.move(5,5);
  await page.mouse.up();
  await page.clock.fastForward(1000);
  await page.evaluate(() => ring());
  await page.clock.fastForward(6000);
  await page.evaluate(() => { ring(5000); update(); });
  assert.equal(await cameras.getByRole('button',{name:/Dismiss camera/}).count(),0);
  assert.deepEqual(requests,[]);
  await page.evaluate(() => ring());
  await cameras.getByRole('img',{name:'Front door'}).waitFor();
});

test('a delayed ring from a busy period cannot swallow a newer eligible detection', async t => {
  const {page,cameras,requests} = await panel(t);
  await page.keyboard.press('ArrowDown');
  await page.clock.fastForward(8000);
  await page.evaluate(() => update({
    [bell]:{state:stamp(4000),attributes:{event_type:'ring'}},
    'event.example_kitchen_door_object_detected':{state:stamp(1000),attributes:{event_type:'person'}},
    'binary_sensor.example_front_door_motion':{state:'on',last_changed:stamp(),attributes:{}}
  }));
  await cameras.getByRole('img',{name:'Kitchen door'}).waitFor();
  assert.deepEqual(requests,['/api/camera_proxy/camera.example_kitchen_door']);
});

test('disconnect closes a manual viewer and drops its in-flight snapshot', async t => {
  const {page,open,cameras} = await panel(t);
  const pending = new Promise(resolve => page.route('**/api/camera_proxy/camera.example_front_door',resolve));
  await open();
  const route = await pending;
  await page.evaluate(() => update({},false));
  await route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="36"/>'});
  await page.evaluate(() => update());
  assert.equal(await cameras.getByRole('dialog').isVisible(),false);
  assert.equal(await cameras.locator('img').count(),0);
});

test('a queued manual viewer close cannot dismiss a newer ring', async t => {
  const {page,open,cameras} = await panel(t);
  await open();
  await cameras.getByRole('button',{name:'Driveway',exact:true}).tap();
  await page.evaluate(() => ring());
  await cameras.getByRole('img',{name:'Driveway'}).waitFor();
  await page.clock.fastForward(7000);
  await cameras.getByRole('dialog').evaluate(dialog => new Promise(resolve => {
    dialog.addEventListener('close',() => resolve(),{once:true});
    dialog.close();
    ring();
  }));
  assert.equal(await cameras.getByRole('button',{name:/Doorbell · Front door/}).isVisible(),true);
});

test('ink survives a ring while editing; the next preview expires beneath an overlay', async t => {
  const {page,requests,cameras,edit} = await panel(t);
  const drawing = await page.locator('#drawCanvas').elementHandle();
  const ink = () => drawing.evaluate(c => c.isConnected && c.toDataURL().length);
  await edit.tap();
  const blank = await ink();
  await page.mouse.move(400,400); await page.mouse.down();
  await page.mouse.move(510,430,{steps:5}); await page.mouse.up();
  const drawn = await ink();
  assert.notEqual(drawn,blank);
  await page.evaluate(() => ring());
  assert.deepEqual(requests,[]);
  await page.getByRole('button',{name:'Done'}).tap();
  await edit.waitFor();
  assert.equal(await ink(),drawn);
  assert.equal(await cameras.getByRole('img').count(),0);
  await page.clock.fastForward(2000);
  await page.evaluate(() => ring());
  assert.equal(await cameras.getByRole('button',{name:/Dismiss camera/}).count(),0);
  await page.clock.fastForward(5000);
  await page.evaluate(() => ring());
  await cameras.getByRole('img',{name:'Front door'}).waitFor();
  await page.evaluate(() => {
    const overlay = document.createElement('dialog');
    overlay.innerHTML = '<input aria-label="Calendar draft">';
    document.body.append(overlay);
    overlay.showModal();
  });
  const draft = page.getByRole('textbox',{name:'Calendar draft'});
  await draft.fill('Unsaved');
  await page.clock.fastForward(61000);
  assert.equal(await draft.evaluate(el => el === document.activeElement),true);
  assert.equal(await draft.inputValue(),'Unsaved');
  await page.keyboard.press('Escape');
  assert.equal(await cameras.getByRole('img').count(),0);
  await edit.tap();
  assert.equal(await ink(),drawn);
});

test('a cached Home card cannot carry a viewer into edit mode or another view', async t => {
  const {page,open,cameras} = await panel(t,'/wall-panel');
  await open();
  const navigate = path => page.evaluate(path => {
    history.pushState(null,'',path);
    window.dispatchEvent(new CustomEvent('location-changed'));
  },path);
  await navigate('/wall-panel/rooms');
  assert.equal(await cameras.getByRole('dialog').isVisible(),false);
  await open();
  assert.equal(await cameras.getByRole('dialog').isVisible(),false);
  await navigate('/wall-panel/home?edit=1');
  await open();
  assert.equal(await cameras.getByRole('dialog').isVisible(),false);
  await navigate('/wall-lab/home');
  await open();
  await cameras.getByRole('dialog').waitFor();
  await navigate('/wall-lab/security');
  assert.equal(await cameras.getByRole('dialog').isVisible(),false);
  await navigate('/wall-panel/home');
  await open();
  await cameras.getByRole('dialog').waitFor();
});
