// Two small slots in Home. HA owns the cards and controls.
type Room = {area?:string; light:string; climate?:string; target?:string};
type RoomConfig = {rooms:Record<string,Room>; climate:string; badges:{entity:string}[]; media?:boolean; lab?:boolean; card_mod?:object};
type RoomHass = {
  areas:Record<string,{name:string;area_id:string;icon?:string|null}>;
  devices:Record<string,{area_id?:string}>;
  entities:Record<string,{hidden?:boolean;area_id?:string;device_id?:string;platform:string}>;
  states:Record<string,{state:string;attributes?:{active_child?:string; entity_id?:string[]; supported_color_modes?:string[]; source_list?:string[]}}>;
  callWS(request:object):Promise<{platform?:string;config_entry_id?:string;response?:Record<string,MusicItem[]>}>;
};
type NativeCard = HTMLElement & {hass:RoomHass};
interface Window { loadCardHelpers():Promise<{createCardElement(config:object):NativeCard}> }
function roomChoice(key:string) {
  let selected = 'Kitchen';
  try { selected = localStorage.getItem(key) || selected; } catch { /* Session only. */ }
  return {key,selected,area:selected};
}
const panelRoom = roomChoice('wall-panel.room'), labRoom = roomChoice('wall-lab.room');

function roomArea(hass:RoomHass,area:string) {
  return Object.values(hass.areas).find(a=>a.name===area);
}

function roomPlayers(hass:RoomHass,area:string) {
  const id = roomArea(hass,area)?.area_id;
  if (!id) return [];
  const controllers:string[] = [], others:string[] = [];
  for (const [key,entry] of Object.entries(hass.entities)) {
    if (!key.startsWith('media_player.') || entry.hidden) continue;
    if ((entry.area_id ?? hass.devices[entry.device_id ?? '']?.area_id) !== id) continue;
    if (['custom_universal_media_player','universal'].includes(entry.platform)) controllers.push(key);
    else others.push(key);
  }
  return controllers.concat(others);
}

// HA Browse has no username parameter. Use MA services only for an explicit profile.
type MusicItem = {name:string;uri:string;media_type:string;artists?:{name:string}[]};
const tablet = 'media_player.kitchen_kitchen_panel_media_player_2';
const profileKey = 'wall-panel.kitchen.profile';
const profiles = new Map([['chris','Chris'],['melanie','Melanie']]);
let profile = '';
try { profile = localStorage.getItem(profileKey) || ''; } catch { /* Session only. */ }

class WallProfile extends HTMLElement {
  private root = this.attachShadow({mode:'open'});
  private select = document.createElement('select');
  private container?:Node;
  private current!:RoomHass;
  constructor() {
    super();
    this.className = 'wall-profile';
    this.root.innerHTML = `<style>
      :host {display:inline-flex;vertical-align:middle;align-self:flex-start} :host([hidden]) {display:none}
      label {display:flex;position:relative;align-items:center;gap:3px;min-height:44px;border-radius:20px;padding:0 6px;font-size:13px}
      :host(:not([compact])) label {background:var(--secondary-background-color);padding:0 14px;font-size:15px}
      select {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:16px}
      label:focus-within {outline:2px solid currentColor}
      button,input {font:inherit;color:inherit;border:0;border-radius:20px;min-height:44px;padding:0 12px;background:var(--secondary-background-color,#eee)}
      button {cursor:pointer}
      dialog {color:var(--primary-text-color);background:var(--card-background-color,white);border:0;border-radius:20px;padding:16px;width:min(520px,85vw)}
      dialog::backdrop {background:#0006} header,form,nav {display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px}
      header {justify-content:space-between} input {min-width:0;flex:1;font-size:16px} nav button {flex:1;padding:0 6px}
      button[aria-pressed=true] {background:#387264;color:white}
      section {max-height:48dvh;overflow:auto;overscroll-behavior:contain}
      section button {width:100%;padding:12px;text-align:left;background:none;overflow-wrap:anywhere}
      section button:nth-child(odd) {background:var(--secondary-background-color,#eee)}
    </style><label><ha-icon icon="mdi:account-music-outline"></ha-icon><span></span></label>`;
    this.select.setAttribute('aria-label','Music profile');
    this.select.add(new Option('Default',''));
    for (const [user,name] of profiles) this.select.add(new Option(name,user));
    this.select.onchange=()=>{
      profile=this.select.value;
      try {localStorage.setItem(profileKey,profile)} catch { /* Session only. */ }
      window.dispatchEvent(new Event(profileKey));
    };
    this.root.querySelector('label')!.append(this.select);
    this.addEventListener('click',e=>e.stopPropagation());
  }
  set hass(hass:RoomHass) {
    this.current = hass;
    const target = hass.states['input_select.kitchen_target']?.state;
    this.hidden = target ? target!=='Tablet' : hass.states['media_player.kitchen_media']?.attributes?.active_child!==tablet;
    if (this.hidden) this.root.querySelector('dialog')?.close();
  }
  private label = () => {
    const name = profiles.get(profile) || 'Profile';
    this.select.value = profiles.has(profile) ? profile : '';
    this.root.querySelector('span')!.textContent=this.hasAttribute('compact') ? name : `Personal music · ${name}`;
    this.root.querySelector('dialog')?.close();
  };
  connectedCallback() {
    this.label();
    window.addEventListener(profileKey,this.label);
    this.container=this.parentNode!;
    this.container.addEventListener('click',this.browse,true);
  }
  disconnectedCallback() {
    window.removeEventListener(profileKey,this.label);
    this.container?.removeEventListener('click',this.browse,true);
    this.root.querySelector('dialog')?.close();
  }
  private browse = (event:Event) => {
    if (this.hidden || !this.select.value || !(event.target instanceof Element) ||
        !event.target.matches('.browse-media,#media-control-row-button-browse_media')) return;
    event.stopPropagation();
    event.preventDefault();
    this.open(this.select.value);
  };
  private open(username:string) {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label','Personal music');
    dialog.innerHTML = `<header><strong>Tablet Speaker · ${profiles.get(username)}</strong><button>Done</button></header>
      <form><input type="search" aria-label="Search music" placeholder="Songs, artists, albums…" required><button>Search</button></form>
      <nav></nav><output></output><section></section>`;
    const input = dialog.querySelector('input')!;
    let starting=false;
    const status = dialog.querySelector('output')!, list = dialog.querySelector('section')!, nav = dialog.querySelector('nav')!;
    dialog.querySelector('button')!.onclick = () => dialog.close();
    let idle:number, request=0;
    const reset = () => { clearTimeout(idle); idle=window.setTimeout(()=>dialog.close(),120000); };
    dialog.onpointerdown = dialog.onkeydown = list.onscroll = reset;
    dialog.onclose = () => {clearTimeout(idle);dialog.remove()};
    const load = async (category:string,offset=0) => {
      if (starting) return;
      const seq=++request;
      list.replaceChildren();
      if (category) input.value='';
      const name=input.value.trim();
      for (const b of nav.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.value===category));
      status.textContent='Loading…';
      try {
        const {config_entry_id,platform}=await this.current.callWS({type:'config/entity_registry/get',entity_id:tablet});
        if (seq!==request || !dialog.open) return;
        if (!config_entry_id || platform!=='music_assistant') throw Error('Missing tablet');
        const types=['track','album','artist','playlist','radio'];
        const params=category ? {media_type:category,offset,limit:40,order_by:'name'} : {media_type:types,name,limit:8};
        const {response}=await this.current.callWS({type:'call_service',domain:'music_assistant',return_response:true,
          service:category?'get_library':'search',service_data:{config_entry_id,username,...params}});
        if (seq!==request || !dialog.open) return;
        if (!response) throw Error('No response');
        const items=category ? response.items : types.flatMap(t=>response[t==='radio'?t:t+'s'] ?? []);
        status.textContent=items.length?'':'No results.';
        const row=(title:string,action:()=>void)=>{
          const b=document.createElement('button');b.textContent=title;b.onclick=action;list.append(b);
        };
        for (const item of items) row([item.name,item.artists?.map(a=>a.name).join(', ')].filter(Boolean).join(' · '),async()=>{
          if (!dialog.open || starting || this.hidden || seq!==request) return;
          starting=true;
          status.textContent='Starting on Tablet Speaker…';
          try {
            await this.current.callWS({type:'call_service',domain:'music_assistant',service:'play_media',target:{entity_id:tablet},
              service_data:{username,media_id:item.uri,media_type:item.media_type,enqueue:'replace'}});
            dialog.close();
          } catch {status.textContent='Playback failed. Check the tablet and this account’s stream limit.';}
          finally {starting=false;}
        });
        if (offset) row('Previous',()=>load(category,offset-40));
        if (category && items.length===40) row('Next',()=>load(category,offset+40));
      } catch {if (seq===request) status.textContent='Music unavailable for this profile. Tap a category to retry.';}
    };
    for (const [type,title] of Object.entries({playlist:'Playlists',album:'Albums',track:'Songs',radio:'Radio'})) {
      const b=document.createElement('button'); b.value=type;b.textContent=title;b.onclick=()=>load(type);nav.append(b);
    }
    dialog.querySelector('form')!.onsubmit=e=>{e.preventDefault();void load('')};
    this.root.append(dialog);
    dialog.showModal();reset();void load('playlist');
  }
}
customElements.define('wall-profile',WallProfile);

class WallRoom extends HTMLElement {
  private config!:RoomConfig;
  private choice = panelRoom;
  private current?:RoomHass;
  private card?:NativeCard;
  private key?:string;
  private players:string[] = [];
  private profile?:WallProfile;
  private controls:NativeCard[] = [];
  private helpers?:Awaited<ReturnType<Window['loadCardHelpers']>>;

  setConfig(config:RoomConfig) {
    this.config = config;
    this.choice = config.lab ? labRoom : panelRoom;
    this.key = undefined;
    if (!config.media) {
      // Old bookmarks otherwise render the default cards under a non-Home URL,
      // where Canvas sync and camera previews are intentionally inactive.
      const path = location.pathname.replace(/\/$/,'');
      const legacy = Object.keys(config.rooms).find(name=>
        path==='/wall-panel/'+(name==='Family Room' ? 'room' : name.toLowerCase().replaceAll(' ','-')));
      if (path!=='/wall-panel/home' && (legacy || path==='/wall-panel/rooms')) {
        if (legacy) this.selectRoom(legacy);
        location.replace('/wall-panel/home');
        return;
      }
      const choice = this.choice;
      if (!Object.hasOwn(config.rooms,choice.selected)) choice.selected = Object.keys(config.rooms)[0];
      choice.area = config.rooms[choice.selected].area ?? choice.selected;
      window.dispatchEvent(new Event('wall-room-changed'));
    }
    this.refresh();
  }
  async connectedCallback() {
    window.addEventListener('wall-room-changed',this.refresh);
    this.helpers = await window.loadCardHelpers();
    this.refresh();
  }
  disconnectedCallback() { window.removeEventListener('wall-room-changed',this.refresh); }
  set hass(hass:RoomHass) {
    const prev = this.current;
    this.current = hass;
    if (!this.config?.media && prev?.areas!==hass.areas) this.key = undefined;
    if (!prev || prev.entities!==hass.entities || prev.areas!==hass.areas || prev.devices!==hass.devices) this.refresh();
    else this.renderRoom();
  }
  private refresh = () => {
    if (this.config?.media && this.current) this.players = roomPlayers(this.current,this.choice.area);
    this.renderRoom();
  };
  private renderRoom() {
    const cfg = this.config, hass = this.current;
    if (!cfg || !hass || !this.helpers) return;
    const key = cfg.media ? this.players.find(id=>hass.states[id]) : this.choice.selected;
    if (key===this.key && this.card) {
      this.card.hass = hass;
      if (this.profile) this.profile.hass=hass;
      for (const card of this.controls) card.hass=hass;
      return;
    }
    this.profile=undefined;
    this.key = key;
    this.hidden = !key;
    if (!key) {
      if (this.card) this.replaceChildren();
      this.card = undefined;
      return;
    }
    if (cfg.media) {
      this.card = this.helpers.createCardElement({type:'media-control',entity:key,card_mod:cfg.card_mod});
    } else {
      const room = cfg.rooms[key];
      const badges = cfg.badges.map(b=>({...b, entity:b.entity==='$light' ? room.light :
        b.entity==='$climate' ? room.climate ?? cfg.climate : b.entity}));
      this.card = this.helpers.createCardElement({type:'heading',heading:key,heading_style:'title',
        icon:roomArea(hass,this.choice.area)?.icon || 'mdi:home-outline',
        badges,tap_action:{action:'fire-dom-event',choose_room:true},
        card_mod:{style:'.content[role="button"] { min-height:44px }'}});
      this.card.addEventListener('ll-custom',event=>{
        if ((event as CustomEvent).detail?.choose_room) this.choose();
      });
    }
    this.card.hass = hass;
    this.controls = [];
    this.replaceChildren(this.card);
    this.style.display = cfg.lab && !cfg.media ? 'grid' : '';
    if (cfg.lab && !cfg.media) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-haspopup','dialog');
      button.style.cssText='display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;font:inherit;font-weight:500;color:inherit;background:var(--secondary-background-color);border:0;border-radius:24px;cursor:pointer';
      button.innerHTML='<ha-icon icon="mdi:tune-variant"></ha-icon> Controls';
      button.onclick=()=>this.showControls(key,cfg.rooms[key]);
      this.append(button);
    }
    if (key==='media_player.kitchen_media') {
      const card=this.card;
      const addProfile=()=>{
        if (this.card!==card) return;
        const browse=card.shadowRoot?.querySelector('.browse-media');
        if (!browse) {this.profile?.remove();return;}
        this.profile ??= new WallProfile();
        this.profile.hass=this.current!;
        if (!this.profile.isConnected) {
          this.profile.setAttribute('compact','');
          browse.before(this.profile);
        }
      };
      // HA can return the element before its lazy module registers the class.
      const connect=()=>{
        if (this.card!==card) return;
        (card as NativeCard & {addController?(c:object):void}).addController?.({hostUpdated:addProfile});
        addProfile();
      };
      if (card.shadowRoot) connect();
      else void customElements.whenDefined(card.localName).then(connect);
    }
  }
  private showControls(name:string,room:Room) {
    const hass=this.current!, states=hass.states;
    const dialog=document.createElement('ha-dialog') as HTMLElement & {headerTitle:string;open:boolean};
    dialog.headerTitle=name;
    dialog.setAttribute('aria-label',name);
    const grid=document.createElement('div');
    grid.style.cssText='display:grid;gap:9px;min-width:0;padding-bottom:12px';
    const add=(card_type:string,entity:string,options:object={})=>{
      const state=states[entity];
      if (!state) return;
      const card=this.helpers!.createCardElement(['unavailable','unknown'].includes(state.state)
        ? {type:'tile',entity,tap_action:{action:'more-info'},icon_tap_action:{action:'more-info'}}
        : {type:'custom:bubble-card',card_type,entity,...options});
      card.hass=hass;
      grid.append(card);
      this.controls.push(card);
    };
    for (const entity of [room.light,...(states[room.light]?.attributes?.entity_id ?? [])]) {
      const slider=states[entity]?.attributes?.supported_color_modes?.some(mode=>!['onoff','unknown'].includes(mode));
      add('button',entity,{
        ...(entity===room.light ? {name:'All lights',icon:'mdi:lightbulb-group-outline'} : {}),
        button_type:slider?'slider':'switch',show_state:!slider,show_attribute:!!slider,attribute:'brightness',
        relative_slide:true,slider_live_update:false,hold_action:{action:'more-info'},
      });
    }
    add('climate',room.climate ?? this.config.climate,{show_state:true});
    if (room.target) add('select',room.target,{name:'Play on',icon:'mdi:speaker',show_state:true});
    const player=roomPlayers(hass,this.choice.area).find(id=>states[id]);
    if (player && states[player].attributes?.source_list?.length) {
      add('select',player,{name:'Input',icon:'mdi:audio-input-rca',select_attribute:'source_list',show_attribute:true,attribute:'source'});
    }
    dialog.append(grid);
    dialog.addEventListener('closed',()=>{this.controls=[];dialog.remove()},{once:true});
    this.append(dialog);
    dialog.open=true;
  }
  private selectRoom(name:string) {
    this.choice.selected = name;
    this.choice.area = this.config.rooms[name].area ?? name;
    try { localStorage.setItem(this.choice.key,name); } catch { /* Session only. */ }
    window.dispatchEvent(new Event('wall-room-changed'));
  }
  private choose() {
    const picker = document.createElement('dialog');
    picker.setAttribute('aria-label','Choose a room');
    picker.style.cssText='color:var(--primary-text-color);background:var(--card-background-color);border:0;border-radius:20px;width:min(460px,80vw)';
    const title = document.createElement('h3');
    title.textContent = 'Choose a room';
    picker.append(title);
    const grid = document.createElement('div');
    grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px';
    picker.append(grid);
    for (const name of [...Object.keys(this.config.rooms),'Cancel']) {
      const button = document.createElement('button');
      button.textContent = name;
      button.style.cssText='font:inherit;color:inherit;background:var(--secondary-background-color);border:0;border-radius:12px;min-height:54px;cursor:pointer';
      if (name===this.choice.selected) {button.setAttribute('aria-current','true');button.style.border='2px solid var(--primary-color)';}
      button.onclick = () => {
        picker.close();
        if (name!=='Cancel') this.selectRoom(name);
      };
      grid.append(button);
    }
    picker.onclose = () => picker.remove();
    this.append(picker);
    picker.showModal();
  }
}
customElements.define('wall-room',WallRoom);

// More Info uses the same profile choice; receiver input selection stays native.
type PlayerInfo = HTMLElement & {stateObj?:{entity_id:string}; hass:RoomHass;
  addController(controller:object):void; removeController(controller:object):void};
window.addEventListener('hass-more-info',async event=>{
  const id = (event as CustomEvent).detail?.entityId;
  const match = /^media_player\.(kitchen|family_room|game_room)_media$/.exec(id);
  if (!match || !/^\/wall-(?:panel|lab)(?:\/home)?\/?$/.test(location.pathname)) return;
  const target = `input_select.${match[1]}_target`;
  const helpers = await window.loadCardHelpers();
  await customElements.whenDefined('more-info-media_player');
  for (let frame=0;frame<60;frame++) {
    await new Promise(requestAnimationFrame);
    const info = document.querySelector('home-assistant')?.shadowRoot?.querySelector('ha-more-info-dialog')
      ?.shadowRoot?.querySelector('ha-more-info-info')?.shadowRoot?.querySelector('more-info-content')
      ?.shadowRoot?.querySelector<PlayerInfo>('more-info-media_player');
    if (!info?.shadowRoot || info.stateObj?.entity_id!==id) continue;
    if (!info.addController || info.shadowRoot.querySelector('.wall-target,.wall-profile')) return;
    const tile = info.hass.states[target] && helpers.createCardElement({type:'tile',entity:target,name:'Speaker',icon:'mdi:speaker-multiple',
      hide_state:true,features_position:'inline',features:[{type:'select-options'}]});
    const music=match[1]==='kitchen' ? new WallProfile() : undefined;
    if (!tile && !music) return;
    const style = document.createElement('style');
    style.textContent = `:host .cover-container {height:clamp(100px,100dvh - 640px,240px)}
      .cover-container .cover-image {width:auto;height:100%;aspect-ratio:1}`;
    info.shadowRoot.append(style);
    if (tile) {tile.className='wall-target';info.shadowRoot.append(tile);}
    if (music) info.shadowRoot.append(music);
    const controller = {
      hostUpdated() {
        if (info.stateObj?.entity_id!==id) return controller.hostDisconnected();
        if (tile) tile.hass = info.hass;
        if (music) music.hass=info.hass;
      },
      hostDisconnected() { info.removeController(controller);tile?.remove();music?.remove();style.remove(); }
    };
    info.addController(controller);
    controller.hostUpdated();
    return;
  }
},true);
