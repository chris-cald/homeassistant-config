// Keep one Canvas Studio instance mounted: moving or cloning it loses unsaved ink.
type Studio = HTMLElement & {
  setConfig(config: object): void;
  hass: unknown;
  fitViewportToCenter(): void;
};

class WallCanvas extends HTMLElement {
  private root = this.attachShadow({mode:'open'});
  private studio = document.createElement('whiteboard-canvas-card') as Studio;
  private observer = new ResizeObserver(() => this.resize());
  private config?: object;
  private ha: unknown;

  constructor() {
    super();
    this.root.innerHTML = `
      <style>
        :host {display:block;position:relative;min-height:var(--space,160px)}
        dialog {display:block;position:static;width:100%;height:var(--space,160px);max-width:none;max-height:none;
          background:transparent;color:inherit;border:none;margin:0;padding:0;overflow:hidden}
        dialog:modal {position:fixed;inset:0;height:100dvh;background:var(--card-background-color,white)}
        button {font:inherit;color:inherit;cursor:pointer;border:0;border-radius:var(--ha-card-border-radius,16px)}
        #edit {position:absolute;inset:0;width:100%;background:transparent}
        #done {position:absolute;top:6px;right:8px;min-height:44px;padding:0 16px;z-index:2;
          background:var(--primary-color,#176b69);color:var(--text-primary-color,white);font-weight:600}
        dialog:not([open]) #done, dialog[open] + #edit {display:none}
      </style>
      <dialog aria-label="Canvas Studio"><button id="done" autofocus>Done</button></dialog>
      <button id="edit" aria-label="Edit Canvas Studio" aria-haspopup="dialog" disabled></button>`;
    const dialog = this.root.querySelector('dialog')!;
    const edit = this.root.querySelector<HTMLButtonElement>('#edit')!;
    this.studio.inert = true;
    edit.onclick = () => {
      this.studio.inert = false;
      dialog.showModal();
      this.studio.fitViewportToCenter();
    };
    this.root.getElementById('done')!.onclick = () => dialog.close();
    dialog.onclose = () => {
      this.studio.inert = true;
      this.studio.fitViewportToCenter();
      edit.focus({preventScroll:true});
    };
  }

  setConfig(config: object) {
    this.config = {...config,type:'custom:whiteboard-canvas-card',hide_header:false,full_height:false};
    if (this.studio.parentNode) this.studio.setConfig(this.config);
  }

  set hass(value: unknown) {
    this.ha = value;
    if (this.studio.parentNode) this.studio.hass = value;
  }

  private resize = () => {
    const top = this.getBoundingClientRect().top + window.scrollY;
    this.style.setProperty('--space', `max(144px, calc(100dvh - ${top}px - var(--ha-view-sections-row-gap,24px) - env(safe-area-inset-bottom)))`);
    if (this.studio.inert && this.studio.isConnected) this.studio.fitViewportToCenter();
  };

  async connectedCallback() {
    await customElements.whenDefined('whiteboard-canvas-card');
    customElements.upgrade(this.studio);
    if (!this.isConnected || !this.config) return;
    if (!this.studio.parentNode) {
      this.studio.setConfig(this.config);
      this.root.querySelector('dialog')!.append(this.studio);
      this.studio.hass = this.ha;
      // Canvas Studio 1.3 exposes no preview mode. Hide chrome, not the live drawing surface.
      const style = document.createElement('style');
      style.textContent = `
        :host {height:100%}
        ha-card {display:flex;flex-direction:column;height:100%;box-sizing:border-box}
        .viewport {flex:1;min-height:0}
        .card-header {padding-right:94px;min-height:56px;box-sizing:border-box}
        #btnToggleFullscreen, .pod-divider:last-of-type,
        :host([inert]) :is(.card-header,.toolbar,#controlPod,.canvas-toast) {display:none!important}
        :host([inert]) {pointer-events:none}`;
      this.studio.shadowRoot!.append(style);
      this.root.querySelector<HTMLButtonElement>('#edit')!.disabled = false;
    }
    // A change in the agenda above can move this card without resizing it.
    for (let el: Element | null = this; el; el = el.parentElement || (el.getRootNode() as ShadowRoot).host) {
      if (el.localName === 'hui-sections-view') break;
      for (let prev = el.previousElementSibling; prev; prev = prev.previousElementSibling) this.observer.observe(prev);
    }
    this.observer.observe(this);
    window.addEventListener('resize',this.resize);
    this.resize();
  }

  disconnectedCallback() {
    this.observer.disconnect();
    window.removeEventListener('resize',this.resize);
  }
}
customElements.define('wall-canvas',WallCanvas);
