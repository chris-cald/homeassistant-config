// Canvas Studio 1.3 has no preview option. Keep HA's card, editor, sync and ink intact.
type Studio = HTMLElement & {
  _config: {sync_channel: string};
  render(): void;
  fitViewportToCenter(): void;
};

const homePanel = /^\/wall-panel(?:\/home)?\/?$/;
function preview(studio: Studio) {
  if (!homePanel.test(location.pathname) || studio._config?.sync_channel !== 'canvas_studio') return;
  const root = studio.shadowRoot;
  if (!root || typeof studio.fitViewportToCenter !== 'function') return;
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
      dialog .viewport {flex:1;min-height:0}
      dialog[open] .card-header {display:flex!important;padding-right:94px!important;min-height:56px;box-sizing:border-box}
      #btnToggleFullscreen, .pod-divider:last-of-type,
      dialog:not([open]) :is(.card-header,.toolbar,#controlPod,.canvas-toast,#wall-done), dialog[open] + #wall-edit {display:none!important}
      #wall-edit, #wall-done {font:inherit;cursor:pointer;border:0;border-radius:var(--ha-card-border-radius,16px);position:absolute}
      #wall-edit {inset:0;width:100%;height:100%;background:transparent}
      #wall-done {top:6px;right:8px;min-height:44px;padding:0 16px;z-index:2;
        background:var(--primary-color,#176b69);color:var(--text-primary-color,white);font-weight:600}
    </style>
    <dialog aria-label="Canvas Studio"><button id="wall-done" autofocus>Done</button></dialog>
    <button id="wall-edit" aria-label="Edit Canvas Studio" aria-haspopup="dialog"></button>`;
  const dialog = template.content.querySelector('dialog')!;
  const edit = template.content.querySelector<HTMLButtonElement>('#wall-edit')!;
  card.inert = true;
  dialog.append(card);
  root.append(template.content);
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
