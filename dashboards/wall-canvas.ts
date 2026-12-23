// Canvas Studio 1.3 has no preview option or private persistence endpoint.
type Studio = HTMLElement & {
  _config: {sync_channel: string; enable_sync: boolean};
  _hass?: {callWS(message: object): Promise<{response: {returncode: number; stdout: string}}>};
  operations: unknown[];
  redoStack: unknown[];
  _baseImageDataUrl: string | null;
  _baseImageElement: HTMLImageElement | null;
  redrawAllOperations(): void;
  loadDrawingFromDataUrl(url: string, bounds: null, preserve: boolean): Promise<void>;
  setupHassSync(): Promise<void>;
  broadcastSyncEvent(): void;
  handleRemoteEvent(): void;
  loadServerChannelCache(): Promise<void>;
  scheduleServerSave(): void;
  saveChannelToServer(clear?: boolean): Promise<void>;
  render(): void;
  fitViewportToCenter(): string;
  notifyHistoryButtons(): void;
  applyTransform(): void;
  viewport: HTMLElement;
  bounds: {minX:number; minY:number; maxX:number; maxY:number};
  scale: number;
  panX: number;
  panY: number;
};

// Keep the native 12-second poll and visibility refresh. All users read the same
// revision; don't mix unversioned peer broadcasts with private snapshots.
function privateSync(studio: Studio, dialog: HTMLDialogElement, edit: HTMLButtonElement) {
  const status = document.createElement('span');
  status.setAttribute('role','alert');
  status.style.cssText = 'position:absolute;bottom:6px;left:6px;z-index:5;background:var(--card-background-color,white);pointer-events:none';
  dialog.append(status);
  studio.setupHassSync = async () => {};
  studio.handleRemoteEvent = studio.broadcastSyncEvent = () => {};
  const action = async (name: string, data = {}) => {
    const {response} = await studio._hass!.callWS({type:'call_service', domain:'shell_command',
      service:`whiteboard_${name}_channel`, service_data:data, return_response:true});
    return response;
  };
  let revision = -1, loading = false, dirty = false, saving = false, timer = 0;
  edit.disabled = true;
  studio.loadServerChannelCache = async () => {
    if (!studio._hass || loading || saving || dirty || dialog.open) return;
    loading = true;
    try {
      const result = await action('load');
      if (result.returncode) throw Error();
      const board = JSON.parse(result.stdout);
      if (!Number.isSafeInteger(board.revision) || !Array.isArray(board.operations)) throw Error();
      status.textContent = '';
      if (board.revision <= revision || dirty || dialog.open || !studio.isConnected) return;
      // Never erase an in-memory drawing when upgrading an already mounted card.
      if (board.revision || !studio.operations.length && !studio._baseImageDataUrl) {
        studio.operations = board.operations;
        studio.redoStack = [];
        studio._baseImageElement = studio._baseImageDataUrl = null;
        if (board.baseImage) await studio.loadDrawingFromDataUrl(board.baseImage, null, true);
        else studio.redrawAllOperations();
        studio.notifyHistoryButtons();
      }
      revision = board.revision;
      edit.disabled = false;
    } catch {
      status.textContent = 'Board offline • retrying';
    } finally { loading = false; }
  };
  studio.scheduleServerSave = () => {
    dirty = true;
    clearTimeout(timer);
    timer = window.setTimeout(() => studio.saveChannelToServer(), 1200);
  };
  studio.saveChannelToServer = async () => {
    clearTimeout(timer);
    timer = 0;
    if (saving) { dirty = true; return; }
    dirty = false;
    saving = true;
    status.textContent = 'Saving…';
    try {
      const bytes = new TextEncoder().encode(JSON.stringify({operations:studio.operations,baseImage:studio._baseImageDataUrl}));
      // HA bounds a rendered command to 256 KiB, including the six arguments.
      if (bytes.length > 192000) {
        dirty = true;
        status.textContent = 'Not synced • board too large. Archive with Save + New.';
        return;
      }
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      const encoded = btoa(binary);
      const chunks: Record<string,string> = {};
      for (let i=0; i<6; i++) chunks[`c${i}`] = encoded.slice(i*60000,(i+1)*60000);
      const result = await action('save', {channel:'canvas_studio', revision, ...chunks});
      if (result.returncode === 2) {
        dirty = true;
        status.textContent = 'Another screen saved first. Archive your drawing before reloading.';
        return;
      }
      if (result.returncode) throw Error();
      revision++;
      status.textContent = '';
      if (dirty) studio.scheduleServerSave();
    } catch {
      dirty = true;
      status.textContent = 'Not synced • edit again to retry';
    } finally { saving = false; }
  };
  dialog.addEventListener('close', () => {
    if (dirty && !saving && timer) void studio.saveChannelToServer();
  });
  if (studio._hass && studio.isConnected) void studio.loadServerChannelCache();
}

const homePanel = /^\/wall-(?:panel|lab)(?:\/home)?\/?$/;
function preview(studio: Studio) {
  if (!homePanel.test(location.pathname) || studio._config?.sync_channel !== 'canvas_studio') return;
  const root = studio.shadowRoot;
  if (!root || !studio.viewport || typeof studio.fitViewportToCenter !== 'function' ||
      typeof studio.notifyHistoryButtons !== 'function' || typeof studio.applyTransform !== 'function') return;
  const card = root.querySelector<HTMLElement>('ha-card');
  if (!card || root.getElementById('wall-edit') || !root.getElementById('drawCanvas')) return;

  // Keep the original ha-card in a single dialog, even when closed. Modal top layer
  // escapes the dashboard grid without a second editor or browser fullscreen API.
  const template = document.createElement('template');
  template.innerHTML = `
    <style>
      :host {position:relative;min-height:var(--wall-space,144px)}
      dialog {display:block;position:static;width:100%;height:var(--wall-space,144px);max-width:none;max-height:none;
        background:transparent;color:inherit;border:none;margin:0;padding:0;overflow:hidden}
      dialog:modal {position:fixed;inset:0;height:100dvh;background:var(--card-background-color,white)}
      dialog ha-card {display:flex;flex-direction:column;height:100%;box-sizing:border-box}
      /* Override Canvas Studio's .viewport.full-height 400px minimum. */
      dialog #viewport {flex:1;min-height:0}
      dialog[open] .card-header {display:flex!important;padding-right:94px!important;min-height:56px;box-sizing:border-box}
      #btnToggleFullscreen, .pod-divider:last-of-type,
      dialog:not([open]) :is(.card-header,.toolbar,#controlPod,.canvas-toast,#wall-done), dialog[open] + #wall-edit {display:none!important}
      #wall-edit, #wall-done {font:inherit;cursor:pointer;border:0;border-radius:var(--ha-card-border-radius,16px);position:absolute}
      #wall-edit {inset:0;width:100%;height:100%;background:transparent;touch-action:none}
      #wall-done {top:6px;right:8px;min-height:44px;padding:0 16px;z-index:2;
        background:var(--primary-color,#176b69);color:var(--text-primary-color,white);font-weight:600}
    </style>
    <dialog aria-label="Canvas Studio"><button id="wall-done" autofocus>Done</button></dialog>
    <button id="wall-edit" aria-label="Edit Canvas Studio" aria-haspopup="dialog"></button>`;
  const dialog = template.content.querySelector('dialog')!;
  const edit = template.content.querySelector<HTMLButtonElement>('#wall-edit')!;
  card.inert = true;
  dialog.append(card);
  root.append(template.content, document.createElement('wall-cameras'));
  if (studio._config.enable_sync) privateSync(studio, dialog, edit);
  // Native fit clamps at 25%, which can clip tall drawings even in the editor.
  const nativeFit = studio.fitViewportToCenter.bind(studio);
  const {viewport} = studio;
  let minimum = 1, centerX = 0, centerY = 0;
  studio.fitViewportToCenter = () => {
    const label = nativeFit();
    const {minX,minY,maxX,maxY} = studio.bounds;
    const w = viewport.clientWidth, h = viewport.clientHeight;
    if (!w || !h) return label;
    if (!Number.isFinite(minX)) {
      minimum = 1;
      centerX = studio.panX;
      centerY = studio.panY;
      return label;
    }
    // Keep small marks inside the editor's native 5x zoom limit.
    minimum = Math.min(w*.94/(maxX-minX), h*.94/(maxY-minY), dialog.open ? 5 : Infinity);
    studio.scale = minimum;
    studio.panX = centerX = (w - (minX+maxX)*minimum)/2;
    studio.panY = centerY = (h - (minY+maxY)*minimum)/2;
    studio.applyTransform();
    return `${Math.round(minimum*100)}%`;
  };
  // Incremental sync, unlike a full cache load, doesn't invoke native fit.
  const notify = studio.notifyHistoryButtons.bind(studio);
  let pending = 0;
  studio.notifyHistoryButtons = () => {
    notify();
    if (!dialog.open && !pending) pending = requestAnimationFrame(() => {
      pending = 0;
      if (studio.isConnected && !dialog.open) studio.fitViewportToCenter();
    });
  };

  // Only the transparent button receives touches; the drawing surface stays inert.
  const gesture = ([a,b]: TouchList) => {
    const rect = viewport.getBoundingClientRect();
    return {x:(a.clientX+b.clientX)/2-rect.left, y:(a.clientY+b.clientY)/2-rect.top,
      distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
  };
  let start: ReturnType<typeof gesture> | undefined;
  edit.ontouchstart = e => {
    if (e.touches.length < 2) return;
    e.preventDefault(); // Don't synthesize a tap after pinching.
    start = gesture(e.touches);
  };
  edit.ontouchmove = e => {
    if (!start || e.touches.length !== 2) return;
    e.preventDefault();
    const next = gesture(e.touches);
    const scale = Math.max(minimum, Math.min(minimum*8, studio.scale*next.distance/(start.distance || 1)));
    const ratio = scale/studio.scale;
    studio.panX = scale === minimum ? centerX : next.x - (start.x-studio.panX)*ratio;
    studio.panY = scale === minimum ? centerY : next.y - (start.y-studio.panY)*ratio;
    studio.scale = scale;
    studio.applyTransform();
    start = next;
  };
  edit.ontouchend = edit.ontouchcancel = () => { start = undefined; };
  edit.onclick = () => {
    card.inert = false;
    dialog.showModal();
    studio.fitViewportToCenter();
  };
  root.getElementById('wall-done')!.onclick = () => dialog.close();
  dialog.onclose = () => {
    card.inert = true;
    studio.fitViewportToCenter();
    edit.focus({preventScroll:true});
  };

  // Agenda changes can move the board without changing its width.
  const resize = new ResizeObserver(() => {
    if (!studio.isConnected) return resize.disconnect();
    if (dialog.open) return;
    const top = studio.getBoundingClientRect().top + window.scrollY;
    studio.style.setProperty('--wall-space', `max(144px, calc(100dvh - ${top}px - var(--ha-view-sections-row-gap,24px) - env(safe-area-inset-bottom)))`);
    studio.fitViewportToCenter();
  });
  resize.observe(studio);
  for (let el: Element | null = studio; el && el.localName !== 'hui-sections-view'; el = el.parentElement || (el.getRootNode() as ShadowRoot).host) {
    for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) resize.observe(prev);
  }
}

const tag = 'whiteboard-canvas-card';
customElements.whenDefined(tag).then(ctor => {
  const proto: Studio = ctor.prototype;
  const render = proto.render;
  if (typeof render !== 'function') return;
  proto.render = function (...args) {
    const result = render.apply(this, args);
    preview(this);
    return result;
  };
  // A cached community module can render first. Check already mounted cards once.
  function existing(root: Document | ShadowRoot) {
    for (const el of root.querySelectorAll('*')) {
      if (el.localName === tag) preview(el as Studio);
      else if (el.shadowRoot) existing(el.shadowRoot);
    }
  }
  if (homePanel.test(location.pathname)) existing(document);
});
