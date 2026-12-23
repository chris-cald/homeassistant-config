// Two small slots in Home. HA owns the cards, controls and media browser.
type Room = {area?:string; light:string; climate?:string};
type RoomConfig = {rooms:Record<string,Room>; climate:string; badges:{entity:string}[]; media?:boolean; card_mod?:object};
type RoomHass = {
  areas:Record<string,{name:string;area_id:string;icon?:string|null}>;
  devices:Record<string,{area_id?:string}>;
  entities:Record<string,{hidden?:boolean;area_id?:string;device_id?:string;platform:string}>;
  states:Record<string,{state:string}>;
};
type NativeCard = HTMLElement & {hass:RoomHass};
interface Window { loadCardHelpers():Promise<{createCardElement(config:object):NativeCard}> }
const roomKey = 'wall-panel.room';
let selected = 'Kitchen';
try { selected = localStorage.getItem(roomKey) || selected; } catch { /* Session only. */ }
let area = selected;

function roomArea(hass:RoomHass) {
  return Object.values(hass.areas).find(a=>a.name===area);
}

function roomPlayers(hass:RoomHass) {
  const id = roomArea(hass)?.area_id;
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

class WallRoom extends HTMLElement {
  private config!:RoomConfig;
  private current?:RoomHass;
  private card?:NativeCard;
  private key?:string;
  private players:string[] = [];
  private helpers?:Awaited<ReturnType<Window['loadCardHelpers']>>;

  setConfig(config:RoomConfig) {
    this.config = config;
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
      if (!Object.hasOwn(config.rooms,selected)) selected = Object.keys(config.rooms)[0];
      area = config.rooms[selected].area ?? selected;
      window.dispatchEvent(new Event(roomKey));
    }
    this.refresh();
  }
  async connectedCallback() {
    window.addEventListener(roomKey,this.refresh);
    this.helpers = await window.loadCardHelpers();
    this.refresh();
  }
  disconnectedCallback() { window.removeEventListener(roomKey,this.refresh); }
  set hass(hass:RoomHass) {
    const prev = this.current;
    this.current = hass;
    if (!this.config?.media && prev?.areas!==hass.areas) this.key = undefined;
    if (!prev || prev.entities!==hass.entities || prev.areas!==hass.areas || prev.devices!==hass.devices) this.refresh();
    else this.renderRoom();
  }
  private refresh = () => {
    if (this.config?.media && this.current) this.players = roomPlayers(this.current);
    this.renderRoom();
  };
  private renderRoom() {
    const cfg = this.config, hass = this.current;
    if (!cfg || !hass || !this.helpers) return;
    const key = cfg.media ? this.players.find(id=>hass.states[id]) : selected;
    if (key===this.key && this.card) { this.card.hass = hass; return; }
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
        icon:roomArea(hass)?.icon || 'mdi:home-outline',
        badges,tap_action:{action:'fire-dom-event',choose_room:true},
        card_mod:{style:'.content[role="button"] { min-height:44px }'}});
      this.card.addEventListener('ll-custom',event=>{
        if ((event as CustomEvent).detail?.choose_room) this.choose();
      });
    }
    this.card.hass = hass;
    this.replaceChildren(this.card);
  }
  private selectRoom(name:string) {
    selected = name;
    area = this.config.rooms[name].area ?? name;
    try { localStorage.setItem(roomKey,name); } catch { /* Session only. */ }
    window.dispatchEvent(new Event(roomKey));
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
      if (name===selected) {button.setAttribute('aria-current','true');button.style.border='2px solid var(--primary-color)';}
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

// Only add the native target selector. Leave both HA Browse buttons untouched.
type PlayerInfo = HTMLElement & {stateObj?:{entity_id:string}; hass:RoomHass;
  addController(controller:object):void; removeController(controller:object):void};
window.addEventListener('hass-more-info',async event=>{
  const id = (event as CustomEvent).detail?.entityId;
  const match = /^media_player\.(kitchen|family_room|game_room)_media$/.exec(id);
  if (!match || !/^\/wall-panel(?:\/home)?\/?$/.test(location.pathname)) return;
  const target = `input_select.${match[1]}_target`;
  const helpers = await window.loadCardHelpers();
  await customElements.whenDefined('more-info-media_player');
  for (let frame=0;frame<60;frame++) {
    await new Promise(requestAnimationFrame);
    const info = document.querySelector('home-assistant')?.shadowRoot?.querySelector('ha-more-info-dialog')
      ?.shadowRoot?.querySelector('ha-more-info-info')?.shadowRoot?.querySelector('more-info-content')
      ?.shadowRoot?.querySelector<PlayerInfo>('more-info-media_player');
    if (!info?.shadowRoot || info.stateObj?.entity_id!==id) continue;
    if (!info.addController || !info.hass.states[target] || info.shadowRoot.querySelector('.wall-target')) return;
    const tile = helpers.createCardElement({type:'tile',entity:target,name:'Speaker',icon:'mdi:speaker-multiple',
      hide_state:true,features_position:'inline',features:[{type:'select-options'}]});
    tile.className='wall-target';
    tile.hass = info.hass;
    const style = document.createElement('style');
    style.textContent = `:host .cover-container {height:clamp(100px,100dvh - 640px,240px)}
      .cover-container .cover-image {width:auto;height:100%;aspect-ratio:1}`;
    info.shadowRoot.append(style,tile);
    const controller = {
      hostUpdated() {
        if (info.stateObj?.entity_id!==id) return controller.hostDisconnected();
        tile.hass = info.hass;
      },
      hostDisconnected() { info.removeController(controller);tile.remove();style.remove(); }
    };
    info.addController(controller);
    return;
  }
},true);
