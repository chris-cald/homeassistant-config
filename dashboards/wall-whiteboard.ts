type Hass = {
  states: Record<string, {state: string; attributes: {board?: string}}>;
  callWS(message: object): Promise<{response?: {saved: boolean}}>;
};

class WallWhiteboard extends HTMLElement {
  private root = this.attachShadow({mode: 'open'});
  private ha!: Hass;
  private revision = '';
  private text = '';
  private strokes: string[] = [];

  setConfig() {
    if (this.root.childElementCount) return;
    const paper = '<svg viewBox="0 0 1000 360" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" aria-label="Handwriting"></svg>';
    this.root.innerHTML = `
      <style>
        :host {display:block;color:var(--primary-text-color,#243046)}
        button,textarea {color:inherit;font:inherit;border:0;border-radius:14px}
        button {cursor:pointer;background:transparent;min-height:46px;padding:0 16px;font-weight:600}
        button:hover {background:color-mix(in srgb,currentColor 6%,transparent)}
        #preview {display:block;width:100%;padding:14px 16px;text-align:left}
        header,footer {display:flex;align-items:center;gap:8px}
        strong {margin-right:auto;font-weight:600}
        ha-icon {color:var(--secondary-text-color,#627387)}
        #note {display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;
          overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap;margin-top:6px;font-weight:400;line-height:1.4}
        dialog {width:min(1080px,94vw);box-sizing:border-box;padding:18px;border:none;border-radius:22px;
          background:var(--card-background-color,white);color:inherit;max-height:95dvh}
        dialog::backdrop {background:#07162d88}
        textarea {width:100%;box-sizing:border-box;resize:vertical;background:transparent;
          padding:12px 4px;font-size:20px;line-height:1.4}
        svg {display:block;width:100%;border-radius:12px;pointer-events:none;
          background:radial-gradient(circle, #839ab548 1px, transparent 1.5px) center / 20px 20px}
        #preview svg {margin-top:8px}
        #preview svg:empty {display:none}
        dialog svg {touch-action:none;pointer-events:auto;user-select:none;cursor:crosshair;
          background-color:color-mix(in srgb,currentColor 4%,transparent)}
        footer {margin-top:12px;flex-wrap:wrap}
        #save {margin-left:auto;background:#11685d;color:white;min-width:88px}
        button:disabled {opacity:.55;cursor:default}
        [role=alert] {color:var(--error-color,#b32828);margin-top:8px}
        [role=alert]:empty {display:none}
        @media (max-width:480px) {dialog {padding:10px} button {padding:0 10px}}
      </style>
      <ha-card><button id="preview" aria-label="Edit whiteboard" aria-describedby="note" disabled>
        <header><strong>Whiteboard</strong><ha-icon icon="mdi:pencil-outline"></ha-icon></header>
        <span id="note"></span>${paper}
      </button></ha-card>
      <dialog aria-label="Edit whiteboard">
        <header><strong>Whiteboard</strong><button id="cancel" autofocus>Cancel</button></header>
        <textarea aria-label="Note" placeholder="Type a note…" rows="2" maxlength="500"></textarea>
        ${paper}
        <div role="alert"></div>
        <footer><button id="undo">Undo</button><button id="clear">Clear ink</button><button id="save">Save</button></footer>
      </dialog>`;
    const dialog = this.root.querySelector('dialog')!;
    const note = this.root.querySelector('textarea')!;
    const ink = dialog.querySelector('svg')!;
    const save = this.root.querySelector<HTMLButtonElement>('#save')!;
    const cancel = this.root.getElementById('cancel')!;
    const error = this.root.querySelector('[role=alert]')!;
    let previous = '';
    let pointer: number | undefined;
    this.root.getElementById('preview')!.onclick = () => {
      previous = this.revision;
      note.value = this.text;
      ink.replaceChildren(...this.strokes.map(path));
      error.textContent = '';
      dialog.showModal();
    };
    cancel.onclick = () => dialog.close();
    dialog.oncancel = e => { if (dialog.inert) e.preventDefault(); };
    this.root.getElementById('undo')!.onclick = () => ink.lastElementChild?.remove();
    this.root.getElementById('clear')!.onclick = () => ink.replaceChildren();

    const point = (event: PointerEvent) => {
      const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(ink.getScreenCTM()!.inverse());
      return `${Math.round(p.x)} ${Math.round(p.y)}`;
    };
    ink.onpointerdown = e => {
      if (pointer !== undefined || e.button !== 0) return;
      pointer = e.pointerId;
      ink.setPointerCapture(pointer);
      const start = point(e);
      ink.append(path(`M${start}L${start}`));
    };
    ink.onpointermove = e => {
      const stroke = ink.lastElementChild;
      if (pointer === e.pointerId && stroke) stroke.setAttribute('d', stroke.getAttribute('d')+' '+point(e));
    };
    ink.onpointerup = ink.onpointercancel = ink.onlostpointercapture = e => {
      if (pointer === e.pointerId) pointer = undefined;
    };
    save.onclick = async () => {
      if (previous !== this.revision) {
        error.textContent = 'The board changed on another screen. Copy your note, then cancel and reopen.';
        return;
      }
      const strokes = Array.from(ink.children, el => el.getAttribute('d'));
      const board = 'v1:' + JSON.stringify({text:note.value, strokes});
      if (board.length > 65536) {
        error.textContent = 'Board full. Undo a stroke or clear the ink before saving.';
        return;
      }
      dialog.inert = true;
      save.textContent = 'Saving…';
      try {
        const {response} = await this.ha.callWS({type:'call_service', domain:'script',
          service:'wall_panel_save', service_data:{previous, board}, return_response:true});
        if (response?.saved) dialog.close();
        else error.textContent = 'Save not confirmed. The board may have changed on another screen.';
      } catch {
        error.textContent = 'Could not save. Your draft is still here. Check the connection and retry.';
      } finally {
        dialog.inert = false;
        save.textContent = 'Save';
      }
    };
  }

  set hass(hass: Hass) {
    this.ha = hass;
    this.setConfig();
    const sensor = hass.states['sensor.wall_panel_board'];
    const revision = sensor?.state ?? 'unavailable';
    const legacy = hass.states['input_text.wall_panel_note']?.state;
    if (revision === this.revision && revision !== 'unknown') return;
    this.revision = revision;
    const preview = this.root.querySelector<HTMLButtonElement>('#preview')!;
    const note = this.root.getElementById('note')!;
    const ink = preview.querySelector('svg')!;
    preview.disabled = true;
    try {
      if (revision === 'unknown' && !sensor.attributes.board) {
        this.text = legacy && !['unknown','unavailable'].includes(legacy) ? legacy : '';
        this.strokes = [];
      } else {
        const data = sensor?.attributes.board;
        if (!data?.startsWith('v1:') || data.length > 65536 || revision === 'unavailable') throw Error();
        const {text, strokes} = JSON.parse(data.slice(3));
        if (typeof text !== 'string' || !Array.isArray(strokes) || strokes.some(s => typeof s !== 'string')) throw Error();
        this.text = text;
        this.strokes = strokes;
      }
      note.textContent = this.text || (this.strokes.length ? '' : 'Tap to write or draw');
      ink.replaceChildren(...this.strokes.map(path));
      preview.disabled = false;
    } catch {
      note.textContent = 'Whiteboard unavailable';
      ink.replaceChildren();
    }
  }
}

function path(d: string) {
  const stroke = document.createElementNS('http://www.w3.org/2000/svg','path');
  stroke.setAttribute('d',d);
  return stroke;
}
customElements.define('wall-whiteboard', WallWhiteboard);
