// Blue Iris supplies images and motion. Scrypted ring IDs retain their old room names.
const cameras = [
  {name:'Front door', id:'camera.argyle_front_doorbell', bell:'event.kitchen_doorbird_d101s_doorbell',
    motion:'binary_sensor.argyle_front_doorbell_motion', objects:'', vehicle:''},
  {name:'Kitchen door', id:'camera.argyle_kitchen_doorbell', bell:'event.foyer_doorbird_d101s_doorbell',
    motion:'binary_sensor.argyle_kitchen_doorbell_motion', objects:'', vehicle:''},
  {name:'Driveway', id:'camera.argyle_driveway_overview', bell:'',
    motion:'binary_sensor.argyle_driveway_overview_motion', objects:'', vehicle:''},
];
type Camera = typeof cameras[number];
type State = {state:string; last_changed?:string; attributes:{event_type?:string}};
type Hass = {connected:boolean; states:Record<string,State>; callApiRaw(method:string,path:string):Promise<Response>};
type Board = HTMLElement & {_hass?:Hass; hass?:Hass};
type Trigger = {time:number; camera:Camera; label:string; seconds:number};
const available = (entity?:State) => entity && !['unknown','unavailable'].includes(entity.state);

// HA cards and their dialogs live in separate shadow trees. Check only on a fresh trigger.
function busy(root:Document | ShadowRoot):boolean {
  const focus = root.activeElement;
  if (focus instanceof HTMLElement && (focus.isContentEditable || focus.matches('input,textarea,select'))) return true;
  if (root.querySelector(':is(dialog[open],ha-dialog[open],wa-dialog[open],:popover-open)')) return true;
  for (const dialog of root.querySelectorAll('[role=dialog],[role=alertdialog]')) {
    if (dialog.getClientRects().length) return true;
  }
  for (const element of root.querySelectorAll('*')) {
    if (element.shadowRoot && busy(element.shadowRoot)) return true;
  }
  return false;
}

class WallCameras extends HTMLElement {
  private root = this.attachShadow({mode:'open'});
  private board!: Board;
  private observer = new MutationObserver(() => this.sync());
  private unwatch?: () => void;
  private observed = new Map<string,{stamp?:string; since:number; state:string}>();
  private priority = 0;
  private until = 0;
  private timer = 0;
  private pointers = new Set<number>();
  private idleAfter = 0;
  private activity = (event:Event) => {
    if (event instanceof PointerEvent) {
      if (event.type === 'pointerdown') this.pointers.add(event.pointerId);
      else this.pointers.delete(event.pointerId);
    } else if (event.type === 'blur') this.pointers.clear();
    this.idleAfter = Date.now()+5000;
  };
  private activityEvents = ['pointerdown','pointerup','pointercancel','keydown'];

  connectedCallback() {
    const parent = this.getRootNode();
    if (!(parent instanceof ShadowRoot) || !parent.getElementById('wall-edit')) return;
    this.board = parent.host as Board;
    this.root.innerHTML = `
      <style>
        button {font:inherit;color:inherit;background:transparent;border:0;border-radius:22px;min-height:44px;min-width:44px;cursor:pointer}
        #preview {position:absolute;inset:0;background:#15171a;color:white;border-radius:16px;overflow:hidden}
        #preview.small {inset:auto 6px 6px auto;width:min(60%,220px);height:min(90%,130px);font-size:14px}
        #preview button {width:100%;height:100%;padding:0}
        #preview img {height:100%}
        #preview strong {position:absolute;bottom:0;left:0;right:0;padding:8px;background:#000b}
        #preview #dismiss {position:absolute;top:4px;right:4px;background:#000b;width:44px;height:44px;font-size:24px}
        dialog {border:0;border-radius:16px;color:white;background:#15171a;padding:12px;width:min(92vw,1200px,calc((92dvh - 80px)*16/9))}
        dialog::backdrop {background:#000a}
        header, #views {display:flex;align-items:center;gap:8px}
        header {justify-content:space-between;margin-bottom:8px}
        #views {flex-wrap:wrap}
        header > button {font-size:24px}
        #views button {background:#ffffff18;padding:0 16px;font-weight:600}
        #views button[aria-pressed=true] {background:#f5f1e9;color:#15171a}
        nav {display:grid;grid-template-columns:2fr 1fr;gap:8px;align-content:center;width:100%;aspect-ratio:16/9}
        nav button {position:relative;padding:0;overflow:hidden;border-radius:10px;background:#08090b;aspect-ratio:16/9;width:100%}
        nav button:first-child {grid-area:1/1/3/2;align-self:center}
        nav strong {position:absolute;bottom:8px;left:8px;background:#000b;border-radius:6px;padding:5px 9px}
        nav.expanded {display:block}
        nav.expanded button:not([hidden]) {display:block;height:100%}
        nav.expanded strong {display:none}
        img {width:100%;object-fit:contain}
        nav img {position:absolute;inset:0;height:100%}
        @media (max-width:600px) {
          #views {gap:4px}
          #views button {padding:0 8px;font-size:14px}
        }
        @media (orientation:portrait) {
          nav {grid-template-columns:1fr;grid-template-rows:repeat(3,minmax(0,1fr));height:min(159vw,calc(90dvh - 132px));aspect-ratio:auto}
          nav button {height:100%;aspect-ratio:auto}
          nav button:first-child {grid-area:auto}
        }
      </style>
      <div id="preview" hidden aria-live="polite">
        <button aria-haspopup="dialog"><span></span><strong></strong></button>
        <button id="dismiss" aria-label="Dismiss camera preview">×</button>
      </div>
      <dialog aria-label="Camera snapshots">
        <header><div id="views" role="group" aria-label="Camera view"></div><button autofocus aria-label="Close">×</button></header>
        <nav aria-label="Cameras"></nav>
      </dialog>`;
    const dialog = this.root.querySelector('dialog')!;
    window.addEventListener('ll-custom',this.openFromBadge);
    this.root.querySelector<HTMLButtonElement>('#dismiss')!.onclick = () => this.clearPreview();
    dialog.querySelector<HTMLButtonElement>('button[autofocus]')!.onclick = () => dialog.close();
    this.observer.observe(parent.querySelector('dialog')!, {attributes:true,attributeFilter:['open']});
    for (const type of this.activityEvents) document.addEventListener(type,this.activity,true);
    window.addEventListener('blur',this.activity);
    window.addEventListener('location-changed', this.sync);
    window.addEventListener('popstate', this.sync);
    document.addEventListener('visibilitychange', this.sync);
    this.sync();
    // Forward Canvas 1.3's setter on this preview only, never the editor or other cards.
    const board = this.board;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(board),'hass')?.set;
    if (!setter || Object.hasOwn(board,'hass')) return;
    Object.defineProperty(board,'hass',{configurable:true,set:(hass:Hass) => {
      setter.call(board,hass);
      this.update(hass);
    }});
    this.unwatch = () => { delete board.hass; };
  }

  disconnectedCallback() {
    this.unwatch?.();
    this.observed.clear();
    clearTimeout(this.timer);
    this.observer.disconnect();
    this.pointers.clear();
    for (const type of this.activityEvents) document.removeEventListener(type,this.activity,true);
    window.removeEventListener('blur',this.activity);
    window.removeEventListener('ll-custom',this.openFromBadge);
    window.removeEventListener('location-changed', this.sync);
    window.removeEventListener('popstate', this.sync);
    document.removeEventListener('visibilitychange', this.sync);
  }

  private openFromBadge = (event:Event) => {
    if (this.hidden || !(event as CustomEvent).detail?.wall_cameras || !this.board._hass?.connected) return;
    this.clearPreview();
    this.view();
  };

  private sync = () => {
    this.hidden = document.hidden || !/^\/wall-(?:panel|lab)(?:\/home)?\/?$/.test(location.pathname) ||
      new URLSearchParams(location.search).has('edit') || !!this.board.shadowRoot!.querySelector('dialog[open]');
    this.update(this.board._hass);
  };

  private update(hass?:Hass) {
    if (this.hidden || !hass?.connected) {
      this.observed.clear();
      this.clearPreview();
      const viewer = this.root.querySelector('dialog')!;
      if (viewer.open) {
        viewer.close();
        // Disconnect pending snapshots now, before the queued close event.
        viewer.querySelector('nav')!.replaceChildren();
      }
      return;
    }
    let best: Trigger | undefined;
    for (const camera of cameras) {
      for (const source of [camera.bell,camera.objects,camera.motion]) {
        if (!source) continue;
        const signal = hass.states[source];
        const time = this.edge(source,signal);
        if (!time || time < this.idleAfter || !available(hass.states[camera.id])) continue;
        const kind = signal.attributes.event_type;
        let trigger: Trigger | undefined;
        if (source === camera.bell && kind === 'ring') trigger = {time,camera,label:'Doorbell',seconds:60};
        if (source === camera.objects && kind === 'person') trigger = {time,camera,label:'Person',seconds:30};
        if (source === camera.objects && camera.vehicle && kind === camera.vehicle) trigger = {time,camera,label:'Vehicle',seconds:20};
        if (source === camera.motion) trigger = {time,camera,label:'Motion',seconds:15};
        // Filter each edge before ranking a batch. Dismissal keeps the cooldown, not a queue.
        if (!trigger || (time < this.until && trigger.seconds <= this.priority)) continue;
        if (!best || trigger.seconds > best.seconds) best = trigger;
      }
    }
    if (best && !this.pointers.size && !busy(document)) this.preview(best);
  }

  // Baseline on mount/reconnect. Consume even rejected edges, never replay on token churn.
  private edge(source:string, signal?:State) {
    const binary = source.startsWith('binary_sensor.');
    if (!signal || signal.state === 'unavailable' || (binary && signal.state === 'unknown')) {
      this.observed.delete(source);
      return;
    }
    const now = Date.now();
    const stamp = binary ? signal.last_changed : signal.state;
    const entry = this.observed.get(source);
    if (!entry) {
      this.observed.set(source,{since:now,state:signal.state,stamp});
      return;
    }
    if (!stamp || stamp === entry.stamp || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp)) return;
    const time = Date.parse(stamp);
    if (!Number.isFinite(time) || time <= entry.since) return;
    const previous = entry.state;
    entry.state = signal.state;
    entry.stamp = stamp;
    entry.since = time;
    if (binary && (previous !== 'off' || signal.state !== 'on')) return;
    if (time <= now && now-time <= 10000) return time;
  }

  private preview({time,camera,label,seconds}:Trigger) {
    this.priority = seconds;
    this.until = time + seconds*1000;
    const preview = this.root.querySelector<HTMLElement>('#preview')!;
    preview.hidden = false;
    preview.classList.toggle('small', label === 'Motion');
    preview.querySelector('strong')!.textContent = `${label} · ${camera.name} · Snapshot`;
    this.snapshot(camera,preview.querySelector('span')!);
    preview.querySelector('button')!.onclick = () => this.view(camera);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.clearPreview(), this.until-Date.now());
  }

  private clearPreview() {
    const preview = this.root.querySelector<HTMLElement>('#preview')!;
    if (preview.hidden) return;
    preview.hidden = true;
    preview.querySelector('span')!.replaceChildren();
    this.root.querySelector('dialog')!.close();
    clearTimeout(this.timer);
  }

  private view(initial?:Camera) {
    const dialog = this.root.querySelector('dialog')!;
    const nav = dialog.querySelector('nav')!;
    const views = dialog.querySelector('#views')!;
    const until = this.until;
    const chips = [undefined,...cameras].map(camera => {
      const chip = document.createElement('button');
      chip.textContent = camera?.name ?? 'All';
      chip.onclick = () => select(camera);
      return {camera,chip};
    });
    views.replaceChildren(...chips.map(({chip}) => chip));
    nav.replaceChildren();
    const tiles = cameras.map(camera => {
      const button = document.createElement('button');
      const image = document.createElement('span');
      const label = document.createElement('strong');
      label.textContent = camera.name;
      button.append(image,label);
      nav.append(button);
      button.onclick = () => select(button.getAttribute('aria-expanded') === 'true' ? undefined : camera);
      return {camera,button,image};
    });
    const select = (selected?:Camera) => {
      nav.classList.toggle('expanded',!!selected);
      for (const {camera,chip} of chips) chip.setAttribute('aria-pressed',String(camera === selected));
      for (const {camera,button,image} of tiles) {
        button.hidden = !!selected && camera !== selected;
        button.setAttribute('aria-label',camera === selected ? 'Show all cameras' : `Expand ${camera.name}`);
        button.setAttribute('aria-expanded',String(camera === selected));
        if (!button.hidden && !image.hasChildNodes()) this.snapshot(camera,image);
      }
    };
    select(initial);
    dialog.onclose = () => {
      if (dialog.open) return;
      views.replaceChildren();
      dialog.onclose = null;
      nav.replaceChildren();
      if (this.until === until) this.clearPreview();
    };
    dialog.showModal();
  }

  private async snapshot({id,name}:Camera, target:HTMLElement) {
    const hass = this.board._hass;
    const camera = hass?.states[id];
    target.textContent = 'Snapshot unavailable';
    if (!hass?.connected || !available(camera)) return;
    // As in HA's downloadCameraSnapshot: no entity_picture credentials in URLs or markup.
    const pending = document.createTextNode('Loading snapshot…');
    target.replaceChildren(pending);
    try {
      const response = await hass.callApiRaw('GET',`camera_proxy/${id}`);
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!pending.isConnected) return;
      const image = new Image();
      image.alt = name;
      image.src = URL.createObjectURL(blob);
      try {
        await image.decode();
        pending.replaceWith(image);
      } finally {
        URL.revokeObjectURL(image.src);
      }
    } catch {
      pending.replaceWith('Snapshot unavailable');
    }
  }
}
customElements.define('wall-cameras', WallCameras);
export {};
