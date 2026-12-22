type MusicItem = {name:string; uri:string; media_type:string; artists?:{name:string}[]};
type MusicReply = {config_entry_id?:string; platform?:string; response?:Record<string,MusicItem[]>};

// The HA media browser can't pass the selected user through library, search and play.
class WallMusic extends HTMLElement {
  hass!: {callWS(request:object):Promise<MusicReply>};
  private root = this.attachShadow({mode:'open'});

  setConfig({entity,profiles}:{entity:string;profiles:Record<string,string>}) {
    this.disconnectedCallback();
    this.root.innerHTML = `<style>
      :host {display:block;color:var(--primary-text-color);--accent:#387264;--paper:color-mix(in srgb,var(--card-background-color,white) 94%,#e8c998)}
      nav,header,form {display:flex;align-items:center;gap:6px}
      button,input {font:inherit;color:inherit;border:0;border-radius:22px;min-height:44px;padding:0 14px;background:var(--secondary-background-color,#eee)}
      button {cursor:pointer;font-weight:500} :host > nav button {background:var(--paper)}
      button:active,button[aria-pressed=true] {background:var(--accent);color:white}
      nav button {flex:1;padding:0 6px} nav ha-icon {margin:0 4px;color:var(--accent)}
      dialog {background:var(--paper);color:inherit;border:none;border-radius:22px;padding:18px;width:min(640px,90vw);height:min(640px,90dvh);box-sizing:border-box}
      dialog[open] {display:flex;flex-direction:column;gap:12px} dialog::backdrop {background:#14202180}
      header {justify-content:space-between;font-size:16px} input {flex:1;min-width:0;font-size:16px}
      section {overflow:auto;overscroll-behavior:contain} section button {display:flex;align-items:center;width:100%;gap:12px;text-align:left;padding:12px 8px;background:none;border-radius:12px}
      section button:nth-child(odd) {background:var(--secondary-background-color,#eee)}
      section span {flex:1;overflow-wrap:anywhere} section small {max-width:45%;overflow-wrap:anywhere} small,output {color:var(--secondary-text-color);font-weight:400}
      output:empty {display:none} small {display:block} ha-icon {flex:none}
      @media(max-width:460px) {dialog {padding:12px;width:96vw} nav {gap:3px;font-size:13px}}
    </style><nav aria-label="Browse music"><ha-icon icon="mdi:playlist-music"></ha-icon></nav>`;
    for (const [label,username] of Object.entries(profiles)) {
      if (!username.trim()) throw Error('Music profiles require a Music Assistant username');
      const button = document.createElement('button');
      button.textContent = label;
      button.setAttribute('aria-label',`Browse music as ${label}`);
      button.setAttribute('aria-haspopup','dialog');
      button.onclick = () => this.browse(entity,label,username);
      this.root.querySelector('nav')!.append(button);
    }
  }

  disconnectedCallback() { this.root.querySelector('dialog')?.close(); }

  private browse(entity:string,label:string,username:string) {
    // Each opening owns its DOM and username. A late reply cannot populate another profile.
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label',`Tablet Speaker · ${label}`);
    dialog.innerHTML = `<header><strong></strong><button autofocus>Done</button></header>
      <form><input type="search" aria-label="Search music" placeholder="Songs, artists, albums…" required><button>Search</button></form>
      <nav aria-label="Library"></nav><output></output><section></section>`;
    dialog.querySelector('strong')!.textContent = `Tablet Speaker · ${label}`;
    dialog.querySelector('button')!.onclick = () => dialog.close();
    const query = dialog.querySelector('input')!;
    const status = dialog.querySelector('output')!;
    const list = dialog.querySelector('section')!;
    const tabs = dialog.querySelector('nav')!;
    let idle:number;
    const reset = () => {
      clearTimeout(idle);
      idle = window.setTimeout(() => dialog.close(),120000);
    };
    dialog.onpointerdown = dialog.onkeydown = list.onscroll = reset;
    dialog.onclose = () => { clearTimeout(idle); dialog.remove(); };
    this.root.append(dialog);
    dialog.showModal();
    reset();

    let busy = false;
    const play = async (item:MusicItem) => {
      if (busy || !dialog.open) return;
      busy = true;
      status.textContent = 'Starting on Tablet Speaker…';
      try {
        await this.hass.callWS({type:'call_service',domain:'music_assistant',service:'play_media',
          target:{entity_id:entity},service_data:{username,media_id:item.uri,media_type:item.media_type,enqueue:'replace'}});
        dialog.close();
      } catch (err) {
        status.textContent = /stream.*limit|limit.*stream|already playing|concurrent stream/i.test((err as Error)?.message)
          ? 'Apple Music allows one stream per account. Stop the other stream or use a different account.'
          : 'Could not start playback. Check the tablet and this profile’s music source.';
      } finally { busy = false; }
    };

    let request = 0;
    const load = async (category:string,offset=0) => {
      if (busy) return;
      const search = !category;
      if (!search) query.value = '';
      const name = query.value.trim();
      if (search && !name) return;
      const current = ++request;
      for (const tab of tabs.querySelectorAll('button')) tab.setAttribute('aria-pressed',String(tab.value===category));
      list.replaceChildren();
      list.scrollTop = 0;
      status.textContent = 'Loading…';
      const limit = 40;
      try {
        const {config_entry_id,platform} = await this.hass.callWS({type:'config/entity_registry/get',entity_id:entity});
        if (!dialog.open || current!==request) return;
        if (!config_entry_id || platform!=='music_assistant') throw Error('Missing tablet');
        const params = search ? {name,media_type:['track','artist','album','playlist','radio'],limit:8}
          : {media_type:category,limit,offset,order_by:'name'};
        const {response} = await this.hass.callWS({type:'call_service',domain:'music_assistant',
          service:search?'search':'get_library',return_response:true,service_data:{config_entry_id,username,...params}});
        if (!dialog.open || current!==request) return;
        if (!response) throw Error('No response');
        const items = search ? ['tracks','artists','albums','playlists','radio'].flatMap(key=>response[key] ?? []) : response.items;
        status.textContent = items.length ? '' : search ? 'No matches.' : 'Nothing here yet. Try Search.';
        for (const item of items) {
          const button = document.createElement('button');
          button.innerHTML = '<ha-icon icon="mdi:play-circle-outline"></ha-icon><span></span><small></small>';
          button.querySelector('span')!.textContent = item.name;
          button.querySelector('small')!.textContent = item.artists?.map(a=>a.name).join(', ') || item.media_type;
          button.setAttribute('aria-label',`Play ${item.name}`);
          button.onclick = () => play(item);
          list.append(button);
        }
        if (!search) for (const [text,start] of [['Previous',offset-limit],['Next',offset+limit]] as const) {
          if (start<0 || (start>offset && items.length<limit)) continue;
          const page = document.createElement('button');
          page.textContent = text;
          page.onclick = () => load(category,start);
          list.append(page);
        }
      } catch (err) {
        if (current!==request) return;
        status.textContent = (err as {code?:string})?.code==='service_validation_error'
          ? `${label} is not set up. Check the Music Assistant account.` : 'Could not load music. Tap a category to retry.';
      }
    };
    dialog.querySelector('form')!.onsubmit = e => { e.preventDefault(); void load(''); };
    for (const [type,title] of Object.entries({playlist:'Playlists',album:'Albums',track:'Songs',radio:'Radio'})) {
      const button = document.createElement('button');
      button.value = type;
      button.textContent = title;
      button.onclick = () => load(type);
      tabs.append(button);
    }
    void load('playlist');
  }
}
customElements.define('wall-music',WallMusic);
