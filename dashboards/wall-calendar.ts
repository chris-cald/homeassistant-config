// Calendar Card Pro 7.0.0: the legend toggles whole entities, not events.
// Filter its visible-event projection, never the data used for sync or editing.
export {};
type Entry = {summary?:string; description?:string; location?:string; _entityId:string};
type Agenda = HTMLElement & {
  config?: {entities: (string | {entity:string})[]};
  hass?: {states:Record<string, {attributes:{friendly_name?:string}}>};
  preview:boolean; editMode:boolean; overlayFrame?:object;
  addController(controller:{hostUpdated():void; hostDisconnected():void}):void;
  requestUpdate():void;
};
const people = ['chris','melanie','jackson','miles','connor','sydney'];
const home = /^\/wall-panel(?:\/home)?\/?$/;
function family(card: Agenda) {
  const ids = card.config?.entities?.map(e => typeof e === 'string' ? e : e.entity);
  return home.test(location.pathname) && !card.preview && !card.editMode && !card.overlayFrame &&
    ids?.includes('calendar.family') && ids.every(id => id === 'calendar.family' || id === 'calendar.miles');
}

function filters(card: Agenda, visible: () => Entry[]) {
  const selected = new Set<string>();
  const bar = document.createElement('div');
  bar.className = 'wall-filters';
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','Filter events by name mentions, not confirmed attendees');
  bar.innerHTML = `<style>
    .wall-filters {display:flex;align-items:center;gap:6px;position:relative;z-index:1;flex:none;
      overflow-x:auto;white-space:nowrap;padding:2px;font:500 14px/1.2 sans-serif}
    .wall-filters button {flex:none;min-width:44px;height:44px;padding:0 10px;cursor:pointer;
      border-radius:22px;border:1px solid var(--divider-color,#999);background:none;color:inherit;font:inherit}
    .wall-filters button[aria-pressed=true] {background:var(--primary-color,#176b69);color:var(--text-primary-color,white);font-weight:bold}
  </style>`;
  for (const type of ['click','keydown','keyup','pointerdown','pointerup']) bar.addEventListener(type, e => e.stopPropagation());
  const buttons = new Map<string,HTMLButtonElement>();
  const update = () => {
    for (const [id,b] of buttons) b.setAttribute('aria-pressed',String(id ? selected.has(id) : !selected.size));
    card.requestUpdate();
  };
  for (const id of ['', ...people]) {
    const button = document.createElement('button');
    const name = id ? id[0].toUpperCase()+id.slice(1) : 'All';
    button.textContent = name;
    if (id) {
      if (id === people[0]) bar.append('Mentions');
      button.setAttribute('aria-label',`Mentions ${name}`+(id === 'miles' ? ' or on Miles calendar' : ''));
    }
    button.onclick = () => {
      if (!id) selected.clear();
      else if (!selected.delete(id)) selected.add(id);
      update();
    };
    buttons.set(id,button);
    bar.append(button);
  }
  Object.defineProperty(card,'Ih',{configurable:true,get() {
    const events = visible();
    if (!selected.size || !family(card) || !Array.isArray(events)) return events;
    return events.filter(event => {
      const words = `${event.summary ?? ''} ${event.description ?? ''}`.toLowerCase().match(/[\p{L}\p{N}_]+/gu);
      return [...selected].some(id => {
        const name = card.hass?.states[`person.${id}`]?.attributes.friendly_name?.split(' ')[0] || id;
        return (id === 'miles' && event._entityId === 'calendar.miles') || words?.includes(name.toLowerCase());
      });
    });
  }});
  update();
  return bar;
}

customElements.whenDefined('calendar-card-pro').then(ctor => {
  const Card = ctor as typeof ctor & {addInitializer(fn:(card:Agenda)=>void):void};
  const visible = Object.getOwnPropertyDescriptor(Card.prototype,'Ih')?.get;
  const grouped = Object.getOwnPropertyDescriptor(Card.prototype,'groupedEvents')?.get;
  if (!visible?.toString().includes('this.events.filter') || !grouped?.toString().includes('this.Ih') ||
      typeof Card.addInitializer !== 'function' || typeof Card.prototype.addController !== 'function') return;
  function attach(card: Agenda) {
    let bar: HTMLElement | undefined;
    const remove = () => {
      if (!bar) return;
      bar.remove();
      bar = undefined;
      Reflect.deleteProperty(card,'Ih');
    };
    const sync = () => {
      const header = family(card) && card.shadowRoot?.querySelector('ha-card.calendar-card-pro > .header-container');
      if (!header) return remove();
      bar ??= filters(card,visible!.bind(card));
      if (header.nextElementSibling !== bar) header.after(bar);
    };
    card.addController({hostUpdated:sync,hostDisconnected:remove});
    if (card.isConnected) sync();
  }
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
