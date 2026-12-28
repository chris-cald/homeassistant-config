// Calendar Card Pro 7.x: the legend toggles whole entities, not events.
// Filter its visible-event projection, never the data used for sync or editing.
export {};
type Entry = {summary?:string; description?:string; location?:string; _entityId:string;
  start?:{dateTime?:string}; _sourceStart?:{dateTime?:string}};
type Place = {friendly_name?:string; latitude?:number; longitude?:number};
type States = Record<string, {state:string; attributes:Place}>;
type Agenda = HTMLElement & {
  config?: {entities: (string | {entity:string})[]; hide_when_empty?:boolean};
  hass?: {states:States};
  preview:boolean; editMode:boolean; overlayFrame?:object;
  groupedEvents: {events: Entry[]}[];
  addController(controller:{hostConnected():void; hostUpdated():void; hostDisconnected():void}):void;
  requestUpdate():void;
};
const people = ['chris','melanie','jackson','miles','connor','sydney'];
const home = /^\/wall-(?:panel|lab)(?:\/home)?\/?$/;
function family(card: Agenda) {
  const ids = card.config?.entities?.map(e => typeof e === 'string' ? e : e.entity);
  // A zero-match selection must never hide the reset control.
  return home.test(location.pathname) && !card.preview && !card.editMode && !card.config?.hide_when_empty &&
    ids?.includes('calendar.family') && ids.every(id => id === 'calendar.family' || id === 'calendar.miles');
}

// Match WCS date keys to Calendar Card Pro's own local day IDs, including
// empty days and the month overlay. No synthetic events or weekday math.
function pickups(card: Agenda, active: boolean) {
  const root = card.shadowRoot;
  if (!root) return;
  if (!active) {
    root.querySelectorAll('.wall-pickup').forEach(icon => icon.remove());
    return;
  }
  for (const date of root.querySelectorAll('[id^="calendar-card-day-"]')) {
    const day = date.id.slice(-10);
    for (const [kind,icon,color] of [['Trash','delete-outline','var(--secondary-text-color)'],['Recycling','recycle','#38865e']]) {
      const sensor = card.hass?.states['sensor.wall_'+kind.toLowerCase()];
      const label = kind+' pickup';
      const current = date.querySelector(`.wall-pickup[aria-label="${label}"]`);
      if (!sensor || ['unavailable','unknown'].includes(sensor.state) || !Object.hasOwn(sensor.attributes,day)) {
        current?.remove();
      } else if (!current) {
        const mark = document.createElement('ha-icon');
        mark.className = 'wall-pickup';
        mark.setAttribute('icon','mdi:'+icon);
        mark.setAttribute('role','img');
        mark.setAttribute('aria-label',label);
        mark.title = label;
        mark.style.cssText = `--mdc-icon-size:18px;color:${color};margin-inline-start:3px`;
        (date.querySelector('.column-date-content .weekday') ?? date).append(mark);
      }
    }
  }
}

// Same local location rule as packages/wall_day.yaml. Never geocode an address.
function needsCar(location: string, home: Place | undefined, zones: Map<string,Place>) {
  const loc = location.trim().toLowerCase();
  if (!loc || ['home','house','our house','our home','home office','at home'].includes(loc) ||
      /https?:\/\/|\b(virtual|online|zoom|webex|facetime|teams|google meet|phone|teleconference|remote)\b/.test(loc)) return false;
  const point = loc.match(/^(?:geo:)?(-?[0-9.]+)\s*,\s*(-?[0-9.]+)$/);
  const target = point && Math.abs(+point[1]) <= 90 && Math.abs(+point[2]) <= 180
    ? {latitude:+point[1],longitude:+point[2]} : zones.get(loc);
  if (home?.latitude == null || home.longitude == null || target?.latitude == null || target.longitude == null) return true;
  const rad = Math.PI/180;
  const a = Math.sin((target.latitude-home.latitude)*rad/2)**2 + Math.cos(home.latitude*rad)*
    Math.cos(target.latitude*rad)*Math.sin((target.longitude-home.longitude)*rad/2)**2;
  return a > Math.sin(0.25/(2*3959))**2; // Haversine, 0.25 miles from zone.home.
}

// HA owns the two-column layout. Widen the agenda in landscape and let
// compact tablets use both columns even below HA's default width cutoff.
function homeGrid(card: Agenda) {
  for (let root=card.getRootNode();root instanceof ShadowRoot;root=root.host.getRootNode()) {
    if (root.host.localName!=='hui-sections-view') continue;
    const style=document.createElement('style');
    style.textContent=`
      :host {--ha-view-sections-row-gap:12px;--ha-view-sections-column-gap:16px}
      :host .wrapper {container-type:inline-size;max-width:1532px}
      @container (min-width:600px) {
        .wrapper.single-column .content {grid-template-columns:repeat(2,minmax(0,1fr))}
        .wrapper.single-column .section:last-child {grid-column:1/-1}
      }
      @media (orientation:landscape) {
        @container (min-width:920px) {
          .wrapper .content {grid-template-columns:minmax(310px,1fr) minmax(0,2fr)}
        }
      }`;
    root.append(style);
    return style;
  }
}

function filters(card: Agenda, key: string, visible: () => Entry[]) {
  const grid = homeGrid(card);
  const selected = new Set<string>();
  const bar = document.createElement('div');
  bar.className = 'wall-filters';
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','Filter events by name mentions, not confirmed attendees');
  bar.innerHTML = `<style>
    .wall-filters {display:flex;flex-wrap:wrap;align-items:center;gap:4px;position:relative;z-index:1;flex:none;
      overflow-x:auto;white-space:nowrap;padding:2px;font:500 14px/1.2 sans-serif}
    ha-card:has(.todo-view) > .wall-filters {display:none}
    .wall-filters button {flex:none;min-width:44px;height:44px;padding:0 10px;cursor:pointer;
      border-radius:22px;border:1px solid var(--divider-color,#999);background:none;color:inherit;font:inherit}
    .wall-filters button[aria-label] {min-width:56px;padding:0 5px}
    .wall-filters button[aria-pressed=true] {background:var(--primary-text-color,#176b69);color:var(--card-background-color,white);font-weight:bold}
    .wall-filters b {display:block;font-size:16px}
    .wall-filters small {display:block;font-size:12px}
    .wall-filters span {margin-inline-start:auto;font-variant-numeric:tabular-nums}
  </style>`;
  for (const type of ['click','keydown','keyup','pointerdown','pointerup']) bar.addEventListener(type, e => e.stopPropagation());
  const buttons = new Map<string,HTMLButtonElement>();
  let idle = 0;
  const activity = () => {
    clearTimeout(idle);
    if (selected.size) idle = window.setTimeout(() => { selected.clear(); update(); }, 5*60000);
  };
  const update = () => {
    activity();
    for (const [id,b] of buttons) b.setAttribute('aria-pressed',String(id ? selected.has(id) : !selected.size));
    card.requestUpdate();
  };
  for (const id of ['', ...people, 'car']) {
    const button = document.createElement('button');
    const name = id ? id[0].toUpperCase()+id.slice(1) : 'All';
    button.textContent = name;
    if (id && id !== 'car') {
      if (id === people[0]) bar.append('Mentions');
      const initials = document.createElement('b');
      initials.textContent = name.slice(0,/^[cm]/.test(id) ? 2 : 1);
      const label = document.createElement('small');
      label.textContent = name;
      button.replaceChildren(initials,label);
      button.title = `Mentions ${name}`+(id === 'miles' ? ' or on Miles calendar' : '');
      button.setAttribute('aria-label',button.title);
    }
    button.onclick = () => {
      if (!id) selected.clear();
      else if (!selected.delete(id)) selected.add(id);
      update();
    };
    buttons.set(id,button);
    bar.append(button);
  }
  // Apply after native visibility, before day splitting and deduplication.
  Object.defineProperty(card,key,{configurable:true,get() {
    const events = visible();
    if (!selected.size || !family(card) || !Array.isArray(events)) return events;
    const states = card.hass?.states ?? {};
    const car = selected.has('car');
    const zones = new Map<string,Place>();
    if (car) for (const id in states) {
      if (!id.startsWith('zone.')) continue;
      const zone = states[id].attributes;
      if (zone.friendly_name) zones.set(zone.friendly_name.toLowerCase(),zone);
    }
    const names = people.filter(id => selected.has(id)).map(id =>
      states[`person.${id}`]?.attributes.friendly_name?.toLowerCase().split(/\s+/)[0] || id);
    return events.filter(event => {
      if (car && !needsCar(event.location ?? '',states['zone.home']?.attributes,zones)) return false;
      if (!names.length || (selected.has('miles') && event._entityId === 'calendar.miles')) return true;
      const words = `${event.summary ?? ''} ${event.description ?? ''}`.toLowerCase().match(/[\p{L}\p{N}_]+/gu);
      return names.some(name => words?.includes(name));
    });
  }});
  const next = document.createElement('span');
  bar.append(next);
  const countdown = () => {
    const now = Date.now();
    let start = Infinity;
    for (const day of card.groupedEvents) for (const event of day.events) {
      const time = Date.parse((event._sourceStart ?? event.start)?.dateTime ?? '');
      if (time > now && time < start) start = time;
    }
    const minutes = Math.ceil((start-now)/60000);
    const hours = Math.floor(minutes/60), rest = minutes%60;
    next.textContent = isFinite(start) ? `Next in ${[hours && hours+'h',rest && rest+'m'].filter(Boolean).join(' ')}` : '';
  };
  window.addEventListener('pointerdown',activity,true);
  window.addEventListener('keydown',activity,true);
  update();
  return {bar,countdown,remove() {
    clearTimeout(idle);
    window.removeEventListener('pointerdown',activity,true);
    window.removeEventListener('keydown',activity,true);
    grid?.remove();
    bar.remove();
    Reflect.deleteProperty(card,key);
    if (card.isConnected && selected.size) card.requestUpdate();
  }};
}

customElements.whenDefined('calendar-card-pro').then(ctor => {
  const Card = ctor as typeof ctor & {addInitializer(fn:(card:Agenda)=>void):void};
  // The minifier renamed the visible-event getter in every 7.0–7.2 release.
  // Only hook the verified first input of the native grouping function.
  const grouped = Object.getOwnPropertyDescriptor(Card.prototype,'groupedEvents')?.get;
  const key = grouped?.toString().match(/return \w+\(this\.(\w+),this\.effectiveConfig,/)?.[1];
  if (!key) return;
  const visible = Object.getOwnPropertyDescriptor(Card.prototype,key)?.get;
  if (!visible?.toString().includes('this.events.filter') ||
      typeof Card.addInitializer !== 'function' || typeof Card.prototype.addController !== 'function' ||
      typeof Card.prototype.requestUpdate !== 'function') return;
  const attach = (card: Agenda) => {
    let row: ReturnType<typeof filters> | undefined;
    let tick: number | undefined;
    const route = () => {
      if (row || family(card)) card.requestUpdate();
    };
    card.addController({
      hostConnected() {
        window.addEventListener('location-changed',route);
        window.addEventListener('popstate',route);
        route();
      },
      hostUpdated() {
        const active = card.isConnected && !!family(card);
        pickups(card,active);
        // The card skips renders for unrelated HA state changes (including WCS).
        if (active && !tick) tick = window.setInterval(() => {
          row?.countdown();
          pickups(card,true);
        },60000);
        if (!active) { clearInterval(tick); tick = undefined; }
        const header = active && !card.overlayFrame && card.shadowRoot?.querySelector('ha-card.calendar-card-pro > .header-container');
        if (!header) {
          row?.remove();
          row = undefined;
          return;
        }
        if (!row && (Object.hasOwn(card,key) || !Object.isExtensible(card))) return;
        row ??= filters(card,key,visible.bind(card));
        if (header.nextElementSibling !== row.bar) header.after(row.bar);
        row.countdown();
      },
      hostDisconnected() {
        clearInterval(tick);
        tick = undefined;
        window.removeEventListener('location-changed',route);
        window.removeEventListener('popstate',route);
        row?.remove();
        row = undefined;
      }
    });
  };
  Card.addInitializer(attach);
  // The dashboard may already be mounted when this resource loads.
  function visit(root:Document | ShadowRoot) {
    for (const el of root.querySelectorAll('*')) {
      if (el instanceof Card) attach(el as Agenda);
      else if (el.shadowRoot) visit(el.shadowRoot);
    }
  }
  if (home.test(location.pathname)) visit(document);
});
