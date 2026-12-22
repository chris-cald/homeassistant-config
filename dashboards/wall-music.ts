type MusicItem = {name:string; uri:string; media_type:string; artists?:{name:string}[]};
type MusicReply = {config_entry_id?:string; platform?:string; response?:Record<string,MusicItem[]>};

const kitchenTarget = 'input_select.kitchen_target';
const profileKey = 'wall-panel.kitchen.profile';
type MusicHass = {
  callWS(request:object):Promise<MusicReply>;
  callService(domain:string, service:string, data:object):Promise<unknown>;
  states:Record<string,{state:string;attributes:{options?:string[]}}>;
};

// The HA media browser can't pass the selected user through library, search and play.
class WallMusic extends HTMLElement {
  hass!: MusicHass;
  private root = this.attachShadow({mode:'open'});

  setConfig({entity,profiles}:{entity:string;profiles:Record<string,string>}, kitchen=false) {
    this.disconnectedCallback();
    this.root.innerHTML = `<style>
      :host {display:block;color:var(--primary-text-color);--accent:#387264;--paper:color-mix(in srgb,var(--card-background-color,white) 94%,#e8c998)}
      nav,header,form {display:flex;align-items:center;gap:6px}
      button,input {font:inherit;color:inherit;border:0;border-radius:22px;min-height:44px;padding:0 14px;background:var(--secondary-background-color,#eee)}
      button {cursor:pointer;font-weight:500} :host > nav button {background:var(--paper)}
      button:active,button[aria-pressed=true] {background:var(--accent);color:white}
      nav button {flex:1;padding:0 6px} nav ha-icon {margin:0 4px;color:var(--accent)}
      dialog {background:var(--paper);color:inherit;border:none;border-radius:22px;padding:18px;width:min(640px,90vw);height:min(640px,90dvh);box-sizing:border-box}
      dialog[open] {display:flex;flex-direction:column;gap:12px} dialog::backdrop {background:#14202180}
      header {justify-content:space-between;font-size:16px} input {flex:1;min-width:0;font-size:16px}
      section {overflow:auto;overscroll-behavior:contain} section button {display:flex;align-items:center;width:100%;gap:12px;text-align:left;padding:12px 8px;background:none;border-radius:12px}
      section button:nth-child(odd) {background:var(--secondary-background-color,#eee)}
      section span {flex:1;overflow-wrap:anywhere} section small {max-width:45%;overflow-wrap:anywhere} small,output {color:var(--secondary-text-color);font-weight:400}
      output:empty {display:none} small {display:block} ha-icon {flex:none}
      @media(max-width:460px) {dialog {padding:12px;width:96vw} nav {gap:3px;font-size:13px}}
    </style><nav aria-label="Browse music"><ha-icon icon="mdi:playlist-music"></ha-icon></nav>`;
    if (kitchen) {
      const nav = this.root.querySelector('nav')!;
      nav.innerHTML = `<style>
        :host > nav {display:grid;grid-template-columns:1fr 1fr;align-items:end;gap:8px;margin-top:12px;text-align:left}
        label {font-size:13px;color:var(--secondary-text-color);min-width:0}
        select {display:block;width:100%;min-height:44px;border:0;border-radius:12px;padding:0 8px;margin-top:4px;
          color:var(--primary-text-color);background:var(--secondary-background-color);font:inherit;font-size:16px}
        :host > nav button {grid-column:1/-1;background:var(--accent);color:white}
        button:disabled {opacity:.65;cursor:default} output {grid-column:1/-1}
        @media(min-width:560px) {:host > nav {grid-template-columns:1fr 1fr 1fr} :host > nav button {grid-column:auto}}
      </style><label>Speaker<select aria-label="Speaker"></select></label>
        <label>Profile<select aria-label="Profile"><option value="">Choose…</option></select></label>
        <button aria-haspopup="dialog">Browse music</button><output></output>`;
      const [speaker,profile] = nav.querySelectorAll('select');
      for (const option of this.hass.states[kitchenTarget]?.attributes.options ?? []) speaker.add(new Option(option));
      for (const [label,user] of Object.entries(profiles)) profile.add(new Option(label,user));
      try { profile.value = localStorage.getItem(profileKey) || ''; } catch { /* Private browser. */ }
      if (!profile.value) profile.value = '';
      profile.onchange = () => {
        try { localStorage.setItem(profileKey,profile.value); } catch { /* Use until closed. */ }
        this.refresh();
      };
      const browse = nav.querySelector('button')!;
      speaker.onchange = async () => {
        const status = nav.querySelector('output')!;
        status.textContent = '';
        speaker.disabled = browse.disabled = true;
        try {
          await this.hass.callService('input_select','select_option',{entity_id:kitchenTarget,option:speaker.value});
        } catch { status.textContent = 'Could not switch speakers. Try again.'; }
        speaker.disabled = false;
        this.refresh();
      };
      browse.onclick = () => this.browse(entity,profile.selectedOptions[0].label,profile.value);
      return;
    }
    for (const [label,username] of Object.entries(profiles)) {
      if (!username.trim()) throw Error('Music profiles require a Music Assistant username');
      const button = document.createElement('button');
      button.textContent = label;
      button.setAttribute('aria-label',`Browse music as ${label}`);
      button.setAttribute('aria-haspopup','dialog');
      button.onclick = () => this.browse(entity,label,username);
      this.root.querySelector('nav')!.append(button);
    }
  }

  refresh() {
    const [speaker,profile] = this.root.querySelectorAll('select');
    const target = this.hass.states[kitchenTarget]?.state;
    if (!speaker.disabled && speaker.value !== target) speaker.value = target ?? '';
    const browse = this.root.querySelector('nav button') as HTMLButtonElement;
    browse.disabled = speaker.disabled || target !== 'Tablet' || !profile.value;
    browse.textContent = target === 'Tablet' ? 'Browse music' : 'Browse music · Tablet only';
    if (target !== 'Tablet') this.root.querySelector('dialog')?.close();
  }

  disconnectedCallback() { this.root.querySelector('dialog')?.close(); }

  private browse(entity:string,label:string,username:string) {
    // Each opening owns its DOM and username. A late reply cannot populate another profile.
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label',`Tablet Speaker · ${label}`);
    dialog.innerHTML = `<header><strong></strong><button autofocus>Done</button></header>
      <form><input type="search" aria-label="Search music" placeholder="Songs, artists, albums…" required><button>Search</button></form>
      <nav aria-label="Library"></nav><output></output><section></section>`;
    dialog.querySelector('strong')!.textContent = `Tablet Speaker · ${label}`;
    dialog.querySelector('button')!.onclick = () => dialog.close();
    const query = dialog.querySelector('input')!;
    const status = dialog.querySelector('output')!;
    const list = dialog.querySelector('section')!;
    const tabs = dialog.querySelector('nav')!;
    let idle:number;
    const reset = () => {
      clearTimeout(idle);
      idle = window.setTimeout(() => dialog.close(),120000);
    };
    dialog.onpointerdown = dialog.onkeydown = list.onscroll = reset;
    dialog.onclose = () => { clearTimeout(idle); dialog.remove(); };
    this.root.append(dialog);
    dialog.showModal();
    reset();

    let busy = false;
    const play = async (item:MusicItem) => {
      if (busy || !dialog.open) return;
      busy = true;
      status.textContent = 'Starting on Tablet Speaker…';
      try {
        await this.hass.callWS({type:'call_service',domain:'music_assistant',service:'play_media',
          target:{entity_id:entity},service_data:{username,media_id:item.uri,media_type:item.media_type,enqueue:'replace'}});
        dialog.close();
      } catch (err) {
        status.textContent = /stream.*limit|limit.*stream|already playing|concurrent stream/i.test((err as Error)?.message)
          ? 'Apple Music allows one stream per account. Stop the other stream or use a different account.'
          : 'Could not start playback. Check the tablet and this profile’s music source.';
      } finally { busy = false; }
    };

    let request = 0;
    const load = async (category:string,offset=0) => {
      if (busy) return;
      const search = !category;
      if (!search) query.value = '';
      const name = query.value.trim();
      if (search && !name) return;
      const current = ++request;
      for (const tab of tabs.querySelectorAll('button')) tab.setAttribute('aria-pressed',String(tab.value===category));
      list.replaceChildren();
      list.scrollTop = 0;
      status.textContent = 'Loading…';
      const limit = 40;
      try {
        const {config_entry_id,platform} = await this.hass.callWS({type:'config/entity_registry/get',entity_id:entity});
        if (!dialog.open || current!==request) return;
        if (!config_entry_id || platform!=='music_assistant') throw Error('Missing tablet');
        const params = search ? {name,media_type:['track','artist','album','playlist','radio'],limit:8}
          : {media_type:category,limit,offset,order_by:'name'};
        const {response} = await this.hass.callWS({type:'call_service',domain:'music_assistant',
          service:search?'search':'get_library',return_response:true,service_data:{config_entry_id,username,...params}});
        if (!dialog.open || current!==request) return;
        if (!response) throw Error('No response');
        const items = search ? ['tracks','artists','albums','playlists','radio'].flatMap(key=>response[key] ?? []) : response.items;
        status.textContent = items.length ? '' : search ? 'No matches.' : 'Nothing here yet. Try Search.';
        for (const item of items) {
          const button = document.createElement('button');
          button.innerHTML = '<ha-icon icon="mdi:play-circle-outline"></ha-icon><span></span><small></small>';
          button.querySelector('span')!.textContent = item.name;
          button.querySelector('small')!.textContent = item.artists?.map(a=>a.name).join(', ') || item.media_type;
          button.setAttribute('aria-label',`Play ${item.name}`);
          button.onclick = () => play(item);
          list.append(button);
        }
        if (!search) for (const [text,start] of [['Previous',offset-limit],['Next',offset+limit]] as const) {
          if (start<0 || (start>offset && items.length<limit)) continue;
          const page = document.createElement('button');
          page.textContent = text;
          page.onclick = () => load(category,start);
          list.append(page);
        }
      } catch (err) {
        if (current!==request) return;
        status.textContent = (err as {code?:string})?.code==='service_validation_error'
          ? `${label} is not set up. Check the Music Assistant account.` : 'Could not load music. Tap a category to retry.';
      }
    };
    dialog.querySelector('form')!.onsubmit = e => { e.preventDefault(); void load(''); };
    for (const [type,title] of Object.entries({playlist:'Playlists',album:'Albums',track:'Songs',radio:'Radio'})) {
      const button = document.createElement('button');
      button.value = type;
      button.textContent = title;
      button.onclick = () => load(type);
      tabs.append(button);
    }
    void load('playlist');
  }
}
customElements.define('wall-music',WallMusic);

// More Info has no profile slot. Attach only to this dialog, never HA's prototype.
const musicHome = () => /^\/wall-panel(?:\/home)?\/?$/.test(location.pathname);
type PlayerInfo = HTMLElement & {
  stateObj?:{entity_id:string}; hass:MusicHass;
  addController(controller:object):void; removeController(controller:object):void;
};
window.addEventListener('hass-more-info', async event => {
  const id = (event as CustomEvent).detail?.entityId;
  if (!musicHome() || id !== 'media_player.kitchen_media') return;
  await customElements.whenDefined('more-info-media_player');
  // The dialog and its lazy-loaded content mount in separate render passes.
  for (let frame=0;frame<60;frame++) {
    await new Promise(requestAnimationFrame);
    const info = document.querySelector('home-assistant')?.shadowRoot?.querySelector('ha-more-info-dialog')
      ?.shadowRoot?.querySelector('ha-more-info-info')?.shadowRoot?.querySelector('more-info-content')
      ?.shadowRoot?.querySelector<PlayerInfo>('more-info-media_player');
    if (!info?.shadowRoot || info.stateObj?.entity_id !== id) continue;
    if (!musicHome() || info.shadowRoot.querySelector('wall-music') || !info.addController) return;
    const music = new WallMusic();
    music.hass = info.hass;
    music.setConfig({entity:'media_player.kitchen_kitchen_panel_media_player_2',
      profiles:{Chris:'chris',Melanie:'melanie',Guest:'wall_guest'}},true);
    const style = document.createElement('style');
    style.textContent = `
      #media-control-row-button-browse_media {display:none}
      :host .cover-container {height:clamp(100px,100dvh - 620px,240px)}
      .cover-container .cover-image {width:auto;height:100%;aspect-ratio:1}`;
    music.append(style);
    info.shadowRoot.append(music);
    const controller = {
      hostUpdated() {
        if (info.stateObj?.entity_id !== id || !musicHome()) return controller.hostDisconnected();
        music.hass = info.hass;
        music.refresh();
      },
      hostDisconnected() { info.removeController(controller);music.remove(); }
    };
    info.addController(controller);
    controller.hostUpdated();
    return;
  }
},true);

// HA's generic browser omits the MA username. Route its shortcut to the same chooser.
window.addEventListener('click',event => {
  if (!musicHome()) return;
  const button = event.composedPath().find(el=>el instanceof Element && el.matches('ha-icon-button.browse-media')) as HTMLElement | undefined;
  const card = (button?.getRootNode() as ShadowRoot | undefined)?.host as (Element & {_config?:{entity:string}}) | undefined;
  if (card?.localName !== 'hui-media-control-card' || card._config?.entity !== 'media_player.kitchen_media') return;
  const more = card.shadowRoot?.querySelector<HTMLElement>('.more-info');
  if (!more) return;
  event.stopPropagation();
  more.click();
},true);
