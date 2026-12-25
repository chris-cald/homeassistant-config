// Two small slots in Home. HA owns the cards and controls.
type Room = {area?:string; light:string; climate?:string; target?:string};
type RoomConfig = {rooms:Record<string,Room>; climate:string; badges:{entity:string}[]; media?:boolean; lab?:boolean; card_mod?:object};
type RoomHass = {
  areas:Record<string,{name:string;area_id:string;icon?:string|null}>;
  devices:Record<string,{area_id?:string}>;
  entities:Record<string,{hidden?:boolean;area_id?:string;device_id?:string;platform:string}>;
  states:Record<string,{state:string;attributes?:{active_child?:string; entity_id?:string[]; supported_color_modes?:string[]; source_list?:string[]; options?:string[]; device_class?:string}}>;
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
type MusicItem = {name:string;uri:string;media_type:string;artists?:{name:string}[];image?:string};
type BrowseRequest = {type:string;entity_id:string;media_content_id?:string;search_query?:string};
type MediaDialog = HTMLElement & {showDialog(params:object):void;closeDialog():void};
const categories = new Map([['playlist','Playlists'],['album','Albums'],['track','Songs'],['artist','Artists'],['radio','Radio']]);
const tablet = 'media_player.kitchen_kitchen_panel_media_player_2';
const profileKey = 'wall-panel.kitchen.profile';
const profiles = new Map([['chris','Chris'],['melanie','Melanie']]);
let profile = '';
try { profile = localStorage.getItem(profileKey) || ''; } catch { /* Session only. */ }

function picker(root:ShadowRoot, name:string, icon:string) {
  root.innerHTML = `<style>
    :host {display:inline-flex;vertical-align:middle;align-self:flex-start;max-width:100%} :host([hidden]) {display:none}
    label {display:flex;position:relative;align-items:center;gap:3px;min-height:44px;border-radius:20px;padding:0 6px;font-size:13px}
    :host(:not([compact])) label {background:var(--secondary-background-color);padding:0 14px;font-size:15px;gap:6px}
    select {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:16px}
    label:focus-within {outline:2px solid currentColor}
  </style><label><ha-icon></ha-icon><span></span><select></select></label>`;
  root.querySelector('ha-icon')!.setAttribute('icon',icon);
  const select=root.querySelector('select')!;
  select.setAttribute('aria-label',name);
  return select;
}

class WallProfile extends HTMLElement {
  private root = this.attachShadow({mode:'open'});
  private select = picker(this.root,'Music profile','mdi:account-music-outline');
  private hostCard?:Element;
  private dialog?:MediaDialog;
  private current!:RoomHass;
  constructor() {
    super();
    this.className = 'wall-profile';
    this.select.add(new Option('Default',''));
    for (const [user,name] of profiles) this.select.add(new Option(name,user));
    this.select.onchange=()=>{
      profile=this.select.value;
      try {localStorage.setItem(profileKey,profile)} catch { /* Session only. */ }
      window.dispatchEvent(new Event(profileKey));
    };
    this.addEventListener('click',e=>e.stopPropagation());
  }
  set hass(hass:RoomHass) {
    this.current = hass;
    const target = hass.states['input_select.kitchen_target']?.state;
    this.hidden = target ? target!=='Tablet' : hass.states['media_player.kitchen_media']?.attributes?.active_child!==tablet;
    if (this.hidden) this.dialog?.closeDialog();
  }
  private label = () => {
    const name = profiles.get(profile) || 'Profile';
    this.select.value = profiles.has(profile) ? profile : '';
    this.root.querySelector('span')!.textContent=name;
    this.dialog?.closeDialog();
  };
  connectedCallback() {
    this.label();
    window.addEventListener(profileKey,this.label);
    this.hostCard=(this.getRootNode() as ShadowRoot).host;
    this.hostCard.addEventListener('show-dialog',this.browse);
  }
  disconnectedCallback() {
    window.removeEventListener(profileKey,this.label);
    this.hostCard?.removeEventListener('show-dialog',this.browse);
    this.dialog?.closeDialog();
  }
  private browse = async (event:Event) => {
    const {dialogTag,dialogImport,dialogParams}=(event as CustomEvent).detail;
    const username=this.select.value;
    if (this.hidden || !username || dialogTag!=='dialog-media-player-browse' ||
        dialogParams?.entityId!=='media_player.kitchen_media' || dialogParams.action!=='play') return;
    event.stopPropagation();
    const notify=(message:string)=>this.dispatchEvent(new CustomEvent('hass-notification',{bubbles:true,composed:true,detail:{message}}));
    try {await dialogImport();} catch {notify('Could not load the music browser.');return;}
    if (this.dialog || !this.isConnected || this.hidden || username!==this.select.value) return;
    const dialog=this.dialog=document.createElement(dialogTag) as MediaDialog;
    let idle:number, starting=false;
    const reset=()=>{clearTimeout(idle);idle=window.setTimeout(()=>dialog.closeDialog(),120000)};
    dialog.onpointerdown=dialog.onkeydown=reset;
    dialog.addEventListener('scroll',reset,true);
    // The nested HA dialog must not dismiss the underlying More Info sheet.
    dialog.addEventListener('closed',e=>e.stopPropagation());
    dialog.addEventListener('dialog-closed',e=>{
      e.stopPropagation(); clearTimeout(idle);dialog.remove();this.dialog=undefined;
    },{once:true});
    // Supply only this dialog's Lit API context. Never replace HA's shared WebSocket.
    dialog.addEventListener('context-request',e=>{
      const request=e as Event & {context:string;callback:(api:object)=>void};
      if (request.context!=='hassApi') return;
      e.stopPropagation();
      request.callback({...this.current,callWS:(message:BrowseRequest)=>this.library(username,message)});
    });
    this.root.append(dialog);
    reset();
    // HA only shows search below the root. Keep the profile folder as the back limit.
    dialog.showDialog({action:'play',entityId:tablet,minimumNavigateLevel:2,
      navigateIds:[{},{media_content_id:'profile',media_content_type:'music_assistant'}],
      mediaPickedCallback:async({item}:{item:{media_content_id:string;media_content_type:string}})=>{
        if (starting || this.dialog!==dialog || this.hidden || !categories.has(item.media_content_type)) return;
        starting=true;
        try {
          await this.current.callWS({type:'call_service',domain:'music_assistant',service:'play_media',target:{entity_id:tablet},
            service_data:{username,media_id:item.media_content_id,media_type:item.media_content_type,enqueue:'replace'}});
          if (this.dialog===dialog) dialog.closeDialog();
        } catch {notify('Playback failed. Check the tablet and this account’s stream limit.');}
        finally {starting=false;}
      }
    });
  };
  private async library(username:string,msg:BrowseRequest) {
    const search=msg.type==='media_player/search_media';
    if (msg.entity_id!==tablet || (!search && msg.type!=='media_player/browse_media')) throw Error('Unexpected music request');
    const folder=(title:string,id:string)=>({title,media_content_id:id,media_content_type:'music_assistant',
      media_class:'directory',can_play:false,can_expand:true,can_search:true});
    const name=profiles.get(username);
    if (!search && (!msg.media_content_id || msg.media_content_id==='profile')) return {...folder(`Tablet Speaker · ${name}`,'profile'),
      children:Array.from(categories,([id,title])=>folder(title,id))};
    const [category,page='0']=(msg.media_content_id||'').split(':');
    const offset=Number(page);
    if (!search && (!categories.has(category) || !Number.isSafeInteger(offset) || offset<0)) throw Error('Unknown music folder');
    const {config_entry_id,platform}=await this.current.callWS({type:'config/entity_registry/get',entity_id:tablet});
    if (!config_entry_id || platform!=='music_assistant') throw Error('Missing tablet');
    const types=categories.has(category) ? [category] : [...categories.keys()];
    const params=search ? {media_type:types,name:msg.search_query,limit:8} : {media_type:category,offset,limit:40,order_by:'name'};
    const {response}=await this.current.callWS({type:'call_service',domain:'music_assistant',return_response:true,
      service:search?'search':'get_library',service_data:{config_entry_id,username,...params}});
    if (!response) throw Error('Music unavailable for this profile');
    const items=search ? types.flatMap(t=>response[t==='radio'?t:t+'s'] ?? []) : response.items;
    const children:object[]=items.map(item=>({title:[item.name,item.artists?.map(a=>a.name).join(', ')].filter(Boolean).join(' · '),
      media_content_id:item.uri,media_content_type:item.media_type,media_class:item.media_type,thumbnail:item.image,can_play:true,can_expand:false}));
    if (search) return {result:children};
    if (items.length===40) children.push(folder('Next',`${category}:${offset+40}`));
    return {...folder(`${categories.get(category)} · ${name}`,msg.media_content_id!),children};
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
  private roomButtons?:Map<string,HTMLButtonElement>;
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
    if (this.roomButtons) this.updateStatus(hass,this.roomButtons);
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
  private updateStatus(hass:RoomHass,buttons:Map<string,HTMLButtonElement>) {
    const playing=new Set<string>(), occupied=new Set<string>(), occupancy=new Set<string>(), motion=new Set<string>();
    for (const [id,entry] of Object.entries(hass.entities)) {
      if (!id.startsWith('media_player.') && !id.startsWith('binary_sensor.')) continue;
      const area=entry.area_id ?? hass.devices[entry.device_id ?? '']?.area_id;
      const state=hass.states[id];
      if (!area || !state) continue;
      if (id.startsWith('media_player.')) {
        if (state.state==='playing') playing.add(area);
        continue;
      }
      const kind=state.attributes?.device_class;
      if (kind==='occupancy' || kind==='presence') {
        occupancy.add(area);
        if (state.state==='on') occupied.add(area);
      } else if (kind==='motion' && state.state==='on') motion.add(area);
    }
    for (const [name,button] of buttons) {
      const room=this.config.rooms[name], area=roomArea(hass,room.area ?? name)?.area_id ?? '';
      const icons=new Map<string,string>();
      if (hass.states[room.light]?.state==='on') icons.set('Lights on','mdi:lightbulb-on');
      if (playing.has(area)) icons.set('Media playing','mdi:play-circle');
      if (occupied.has(area)) icons.set('Occupied','mdi:account');
      else if (!occupancy.has(area) && motion.has(area)) icons.set('Motion detected','mdi:motion-sensor');
      const description=[...icons.keys()].join(', ');
      if ((button.getAttribute('aria-description') ?? '')===description) continue;
      button.replaceChildren(name);
      if (!description) {button.removeAttribute('aria-description');continue;}
      button.setAttribute('aria-description',description);
      const strip=document.createElement('span');
      strip.style.cssText='display:flex;justify-content:center;gap:6px;color:var(--primary-color);--mdc-icon-size:18px';
      strip.setAttribute('aria-hidden','true');
      for (const [title,icon] of icons) {
        const el=document.createElement('ha-icon');
        el.setAttribute('icon',icon);el.title=title;strip.append(el);
      }
      button.append(strip);
    }
  }
  private choose() {
    const picker = document.createElement('dialog');
    const buttons=this.roomButtons=new Map<string,HTMLButtonElement>();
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
      if (name!=='Cancel') buttons.set(name,button);
      button.style.cssText='font:inherit;color:inherit;background:var(--secondary-background-color);border:0;border-radius:12px;min-height:62px;cursor:pointer';
      if (name===this.choice.selected) {button.setAttribute('aria-current','true');button.style.border='2px solid var(--primary-color)';}
      button.onclick = () => {
        picker.close();
        if (name!=='Cancel') this.selectRoom(name);
      };
      grid.append(button);
    }
    this.updateStatus(this.current!,buttons);
    picker.setAttribute('closedby','any');
    if (picker.closedBy===undefined) picker.onclick=e=>{
      if (e.target!==picker) return;
      const r=picker.getBoundingClientRect();
      if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) picker.close();
    };
    picker.onclose = () => {
      if (this.roomButtons===buttons) this.roomButtons=undefined;
      picker.remove();
    };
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
  await customElements.whenDefined('more-info-media_player');
  for (let frame=0;frame<60;frame++) {
    await new Promise(requestAnimationFrame);
    const info = document.querySelector('home-assistant')?.shadowRoot?.querySelector('ha-more-info-dialog')
      ?.shadowRoot?.querySelector('ha-more-info-info')?.shadowRoot?.querySelector('more-info-content')
      ?.shadowRoot?.querySelector<PlayerInfo>('more-info-media_player');
    if (!info?.shadowRoot || info.stateObj?.entity_id!==id) continue;
    if (!info.addController || info.shadowRoot.querySelector('.wall-pickers')) return;
    const row=document.createElement('div');
    row.className='wall-pickers';
    const speaker=document.createElement('span');
    speaker.className='wall-target';
    const root=speaker.attachShadow({mode:'open'});
    const select=picker(root,'Speaker','mdi:speaker-multiple');
    let options:string[]|undefined;
    select.onchange=async()=>{
      select.disabled=true;
      try {
        await info.hass.callWS({type:'call_service',domain:'input_select',service:'select_option',target:{entity_id:target},service_data:{option:select.value}});
      } catch {
        select.value=info.hass.states[target]?.state ?? '';
        info.dispatchEvent(new CustomEvent('hass-notification',{bubbles:true,composed:true,detail:{message:'Could not change speaker.'}}));
      } finally {select.disabled=false;}
    };
    const music=match[1]==='kitchen' ? new WallProfile() : undefined;
    row.append(speaker);
    if (music) row.append(music);
    const style = document.createElement('style');
    style.textContent = `:host .cover-container {height:clamp(100px,100dvh - 640px,240px)}
      .cover-container .cover-image {width:auto;height:100%;aspect-ratio:1}
      .wall-pickers {display:flex;flex-wrap:wrap;gap:8px}
      .controls-row:has(.wall-pickers) {justify-content:center;flex-wrap:wrap;gap:8px;align-items:center}
      .controls-row .wall-pickers {display:contents}
      .controls-row .wall-pickers > * {order:-2;align-self:center}
      #media-control-row-button-browse_media {order:-1}`;
    info.shadowRoot.append(style);
    // More Info doesn't re-render when only the room's input_select changes.
    let unsubscribe:(()=>void)|undefined;
    const update=(states:RoomHass['states'],stop?:()=>void)=>{
      if (stop) unsubscribe=stop;
      const state=states[target];
      if (options!==state?.attributes?.options) {
        options=state?.attributes?.options;
        select.replaceChildren(...(options ?? []).map(value=>new Option(value,value)));
      }
      speaker.hidden=!options?.includes(state?.state);
      if (!speaker.hidden && select.value!==state.state) select.value=state.state;
      const label=root.querySelector('span')!;
      if (state && label.textContent!==state.state) label.textContent=state.state;
      if (music) music.hass={...info.hass,states};
    };
    const controller = {
      hostUpdated() {
        if (info.stateObj?.entity_id!==id) return controller.hostDisconnected();
        const controls=info.shadowRoot!.querySelector('#media-control-row-button-browse_media')?.closest('.controls-row');
        if (controls && row.parentNode!==controls) controls.prepend(row);
        if (!controls && row.parentNode!==info.shadowRoot) info.shadowRoot!.append(row);
        if (!unsubscribe) update(info.hass.states);
      },
      hostDisconnected() { unsubscribe?.();info.removeController(controller);row.remove();style.remove(); }
    };
    info.addController(controller);
    controller.hostUpdated();
    row.dispatchEvent(Object.assign(new Event('context-request',{bubbles:true,composed:true}),{
      context:'states',contextTarget:row,subscribe:true,callback:update
    }));
    return;
  }
},true);
