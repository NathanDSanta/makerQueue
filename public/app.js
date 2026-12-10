import { openViewer, PREVIEWABLE, fmtSize } from './viewer.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const STATUS = { queue: 'In queue', printing: 'Printing', printed: 'Printed' };
const ORDER = ['queue', 'printing', 'printed'];
const AUTO_SOURCES = ['makerworld', 'printables', 'thingiverse'];
const NOBODY = '';

const state = {
  items: [],
  sources: {},
  filter: 'all',
  search: '',
  group: store.get('mq-group', 'none'),
  collapsed: new Set(store.get('mq-collapsed', [])),
  preview: null,
  openId: null,
  drawerProfiles: null,
  colls: null,
  activeColl: null,
  designs: [],
  designTotal: null,
  designOffset: 0,
};

// ------------------------------------------------------------------ api
async function api(path, opts = {}) {
  const isFile = opts.body instanceof Blob;
  const res = await fetch(path, {
    ...opts,
    headers: opts.body && !isFile ? { 'Content-Type': 'application/json', ...(opts.headers || {}) } : opts.headers,
    body: opts.body && !isFile && typeof opts.body === 'object' ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; e.data = data; throw e; }
  return data;
}

function toast(msg, kind = 'ok') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = 0; setTimeout(() => t.remove(), 300); }, kind === 'err' ? 5000 : 2600);
}

const ICON = {
  cube: '<svg viewBox="0 0 24 24"><path d="M12 2.5 3.5 7.2v9.6L12 21.5l8.5-4.7V7.2L12 2.5Zm0 2.3 6.1 3.4L12 11.6 5.9 8.2 12 4.8Zm-6.5 5.1 5.5 3.1v6.1l-5.5-3.1V9.9Zm7.5 9.2v-6.1l5.5-3.1v6.1L13 19.1Z" fill="currentColor"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M14.7 5.3a1 1 0 0 1 0 1.4L9.4 12l5.3 5.3a1 1 0 0 1-1.4 1.4l-6-6a1 1 0 0 1 0-1.4l6-6a1 1 0 0 1 1.4 0Z" fill="currentColor"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9.3 5.3a1 1 0 0 1 1.4 0l6 6a1 1 0 0 1 0 1.4l-6 6a1 1 0 0 1-1.4-1.4l5.3-5.3-5.3-5.3a1 1 0 0 1 0-1.4Z" fill="currentColor"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M5.3 9.3a1 1 0 0 1 1.4 0l5.3 5.3 5.3-5.3a1 1 0 1 1 1.4 1.4l-6 6a1 1 0 0 1-1.4 0l-6-6a1 1 0 0 1 0-1.4Z" fill="currentColor"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M12 5c5 0 8.8 4.2 9.8 6.4a1.5 1.5 0 0 1 0 1.2C20.8 14.8 17 19 12 19s-8.8-4.2-9.8-6.4a1.5 1.5 0 0 1 0-1.2C3.2 9.2 7 5 12 5Zm0 3.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" fill="currentColor"/></svg>',
  ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6a1 1 0 1 1-2 0V7.4l-7.3 7.3a1 1 0 0 1-1.4-1.4L16.6 6H14a1 1 0 1 1 0-2ZM5 7a2 2 0 0 1 2-2h4a1 1 0 1 1 0 2H7v10h10v-4a1 1 0 1 1 2 0v4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7Z" fill="currentColor"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6.7 5.3 12 10.6l5.3-5.3a1 1 0 1 1 1.4 1.4L13.4 12l5.3 5.3a1 1 0 0 1-1.4 1.4L12 13.4l-5.3 5.3a1 1 0 0 1-1.4-1.4l5.3-5.3-5.3-5.3a1 1 0 0 1 1.4-1.4Z" fill="currentColor"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 3a1 1 0 0 1 1 1v9.6l3.3-3.3a1 1 0 0 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.4l3.3 3.3V4a1 1 0 0 1 1-1ZM5 19a1 1 0 1 0 0 2h14a1 1 0 1 0 0-2H5Z" fill="currentColor"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M9 3h6a1 1 0 0 1 1 1v1h4a1 1 0 1 1 0 2h-1l-.9 12.1A2 2 0 0 1 16.1 21H7.9a2 2 0 0 1-2-1.9L5 7H4a1 1 0 0 1 0-2h4V4a1 1 0 0 1 1-1Zm-2 4 .9 12h8.2L17 7H7Z" fill="currentColor"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 4a1 1 0 0 1 1 1v6h6a1 1 0 1 1 0 2h-6v6a1 1 0 1 1-2 0v-6H5a1 1 0 1 1 0-2h6V5a1 1 0 0 1 1-1Z" fill="currentColor"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 6a2 2 0 0 1 2-2h4.6l2 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z" fill="currentColor"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 2a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 2a1 1 0 0 1 1 1v3.6l2.7 2.7a1 1 0 0 1-1.4 1.4l-3-3A1 1 0 0 1 11 12V8a1 1 0 0 1 1-1Z" fill="currentColor"/></svg>',
  weight: '<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 1 2.8 4h2.4a2 2 0 0 1 2 1.6l1.6 9A2 2 0 0 1 18.8 20H5.2a2 2 0 0 1-2-2.4l1.6-9a2 2 0 0 1 2-1.6h2.4A3 3 0 0 1 12 3Zm0 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" fill="currentColor"/></svg>',
  printer: '<svg viewBox="0 0 24 24"><path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 2v14h14V5H5Zm3 2h8v3h-2.5l-1.5 2-1.5-2H8V7Zm-1 9h10v2H7v-2Z" fill="currentColor"/></svg>',
  user: '<svg viewBox="0 0 24 24"><path d="M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0 10c4.4 0 8 2.2 8 5v1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1c0-2.8 3.6-5 8-5Z" fill="currentColor"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7L12 3Z" fill="currentColor"/></svg>',
};

const thumbHtml = (src, cls = '') =>
  `<div class="thumb ${cls}">${src ? `<img src="${esc(src)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div class="ph">${ICON.cube}</div></div>`;
const srcBadge = (it) => `<span class="badge" style="--c:${it.sourceColor || '#888'}">${esc(it.sourceName || '')}</span>`;
const imgOf = (it) => it.thumb || it.image;

function timeAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  const u = [[86400 * 30, 'mo'], [86400 * 7, 'w'], [86400, 'd'], [3600, 'h'], [60, 'm']];
  for (const [n, l] of u) if (s >= n) return `${Math.floor(s / n)}${l} ago`;
}
const fmtDur = (sec) => {
  if (!sec) return '—';
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
};
const fmtG = (g) => (g == null ? '—' : `${g >= 1000 ? (g / 1000).toFixed(2) + ' kg' : Math.round(g) + ' g'}`);
const fmtM = (m) => (m == null ? '' : `${(+m).toFixed(m < 10 ? 2 : 1)} m`);

// person colours are stable per name
function personColor(name) {
  if (!name) return '#6b7280';
  let h = 0;
  for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 62% 52%)`;
}
const initials = (n) => (n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const avatar = (n, cls = '') => `<span class="avatar ${cls}" style="--pc:${personColor(n)}">${n ? esc(initials(n)) : ICON.user}</span>`;

// the best stats we know for an item: chosen profile, else a sliced 3MF, else nothing
function itemStats(it) {
  if (it.profile && (it.profile.prediction || it.profile.weight)) return it.profile;
  const f = (it.files || []).find((x) => x.stats?.prediction || x.stats?.weight);
  return f ? f.stats : null;
}
// the file to hand out when someone hits "Download"
function primaryFile(it) {
  const files = it.files || [];
  return files.find((f) => it.profile && f.instanceId === it.profile.instanceId) || files.find((f) => /\.3mf$/i.test(f.name)) || files[0] || null;
}
const people = () => {
  const m = new Map();
  for (const i of state.items) if (i.forWho) m.set(i.forWho.toLowerCase(), i.forWho);
  return [...m.values()].sort((a, b) => a.localeCompare(b));
};

// ------------------------------------------------------------------ shared UI pieces
function filamentChips(list = []) {
  return list.map((f) => `<span class="fil"><i style="background:${esc(f.color || '#999')}"></i>${esc(f.type || 'Filament')} <b>${fmtG(f.usedG)}</b>${f.usedM ? `<em>${fmtM(f.usedM)}</em>` : ''}</span>`).join('');
}

function statLine(s) {
  if (!s) return '';
  return `<div class="statline">
    ${s.prediction ? `<span title="Estimated print time">${ICON.clock}${fmtDur(s.prediction)}</span>` : ''}
    ${s.weight ? `<span title="Filament">${ICON.weight}${fmtG(s.weight)}</span>` : ''}
    ${s.printer ? `<span title="Printer">${ICON.printer}${esc(s.printer)}${s.nozzle ? ` · ${s.nozzle} mm` : ''}</span>` : ''}
    ${s.plates?.length > 1 ? `<span>${s.plates.length} plates</span>` : ''}
  </div>`;
}

function statsPanel(s, { plates = true } = {}) {
  if (!s) return '';
  const tiles = [
    s.prediction && ['Print time', fmtDur(s.prediction)],
    s.weight && ['Filament', fmtG(s.weight)],
    s.plates?.length && ['Plates', s.plates.length],
    s.printer && ['Printer', `${esc(s.printer)}${s.otherPrinters?.length ? ` <small>+${s.otherPrinters.length}</small>` : ''}`],
    s.nozzle && ['Nozzle', `${s.nozzle} mm`],
    s.layerHeight && ['Layer', `${s.layerHeight} mm`],
    s.infill && ['Infill', esc(s.infill)],
    s.walls && ['Walls', s.walls],
    s.needAms && ['AMS', 'Needed'],
    s.volumeCm3 && ['Volume', `${s.volumeCm3} cm³`],
    s.size && ['Size', `${s.size.join(' × ')} mm`],
    s.solidPlaG && ['PLA if solid', `≤ ${fmtG(s.solidPlaG)}`],
  ].filter(Boolean);
  return `<div class="stats">
    <div class="stat-tiles">${tiles.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
    ${s.filaments?.length ? `<div class="fils">${filamentChips(s.filaments)}</div>` : ''}
    ${plates && s.plates?.length > 1 ? `<div class="plates">${s.plates.map((p) => `
      <div class="plate">
        ${p.thumbnail ? `<img src="${esc(p.thumbnail)}" loading="lazy" referrerpolicy="no-referrer">` : `<div class="plate-n">${p.index ?? ''}</div>`}
        <div><b>Plate ${p.index ?? ''}${p.name ? ` · ${esc(p.name)}` : ''}</b>
        <span>${fmtDur(p.prediction)} · ${fmtG(p.weight)}</span>
        <span class="mini-fils">${(p.filaments || []).map((f) => `<i title="${esc(f.type)} ${fmtG(f.usedG)}" style="background:${esc(f.color)}"></i>`).join('')}</span></div>
      </div>`).join('')}</div>` : ''}
    ${s.otherPrinters?.length ? `<div class="hint">Also works on: ${s.otherPrinters.map(esc).join(', ')}</div>` : ''}
    ${s.kind === 'stl' ? `<div class="hint">STL files hold no slicing data, so print time and filament depend on your slicer settings.</div>` : ''}
  </div>`;
}

function profileList(profiles, selected, name = 'profile') {
  if (!profiles?.length) return '<div class="hint">This model has no print profiles.</div>';
  return `<div class="profiles" role="radiogroup">${profiles.map((p) => `
    <label class="profile ${p.instanceId === selected ? 'on' : ''}">
      <input type="radio" name="${name}" value="${p.instanceId}" ${p.instanceId === selected ? 'checked' : ''} hidden>
      ${p.cover ? `<img src="${esc(p.cover)}" loading="lazy" referrerpolicy="no-referrer">` : `<div class="pcover">${ICON.cube}</div>`}
      <div class="pbody">
        <div class="ptitle">${esc(p.title)}${p.isDefault ? '<span class="pill">Default</span>' : ''}</div>
        ${statLine(p)}
        <div class="pmeta">${p.filaments.map((f) => `<i class="dotc" style="background:${esc(f.color)}" title="${esc(f.type)}"></i>`).join('')}
          ${p.prints != null ? `<span>${p.prints.toLocaleString()} prints</span>` : ''}
          ${p.rating ? `<span>${ICON.star}${p.rating}</span>` : ''}
          ${p.creator ? `<span>by ${esc(p.creator)}</span>` : ''}</div>
      </div>
    </label>`).join('')}</div>`;
}

function personPicker(id, value = '') {
  const list = people();
  return `<div class="person-pick">
    <input type="text" id="${id}" list="peopleList" value="${esc(value)}" placeholder="Who is it for?" autocomplete="off" data-field-person>
    ${list.length ? `<div class="person-chips">${list.map((p) => `<button type="button" class="pchip ${p === value ? 'on' : ''}" data-person="${esc(p)}" data-for="${id}">${avatar(p, 'xs')}${esc(p)}</button>`).join('')}</div>` : ''}
  </div>`;
}
function refreshPeopleList() {
  $('#peopleList').innerHTML = people().map((p) => `<option value="${esc(p)}">`).join('');
}
// clicking a person chip fills the matching input (works in preview, drawer and modal)
document.addEventListener('click', (e) => {
  const c = e.target.closest('.pchip[data-for]');
  if (!c) return;
  const input = document.getElementById(c.dataset.for);
  if (!input) return;
  input.value = input.value === c.dataset.person ? '' : c.dataset.person;
  c.parentElement.querySelectorAll('.pchip').forEach((x) => x.classList.toggle('on', x.dataset.person === input.value));
  input.dispatchEvent(new Event('change', { bubbles: true }));
});

// ------------------------------------------------------------------ routing / tabs
function route() {
  const tab = (location.hash.slice(1) || 'queue').split('/')[0];
  const t = ['queue', 'collections', 'settings'].includes(tab) ? tab : 'queue';
  $$('.tab').forEach((a) => a.classList.toggle('active', a.dataset.tab === t));
  $$('.view').forEach((v) => (v.hidden = v.id !== `view-${t}`));
  if (t === 'collections' && !state.colls) loadCollections();
  if (t === 'settings') loadSettings();
}
window.addEventListener('hashchange', route);

$('#themeToggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('mq-theme', next);
  try { localStorage.setItem('mq-theme', next); } catch {}
});

// ------------------------------------------------------------------ queue: add flow
$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#urlInput').value.trim();
  if (!url) return;
  const btn = $('#lookupBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> Looking up';
  try {
    state.preview = await api('/api/resolve', { method: 'POST', body: { url } });
    renderPreview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Look up';
  }
});

$('#urlInput').addEventListener('paste', () => setTimeout(() => {
  const v = $('#urlInput').value.trim();
  if (/^https?:\/\//.test(v)) $('#addForm').requestSubmit();
}, 0));

function renderPreview() {
  const p = state.preview;
  const el = $('#preview');
  if (!p) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const auto = AUTO_SOURCES.includes(p.source);
  const sel = p.profiles?.find((x) => x.instanceId === p.selectedProfile);
  el.innerHTML = `
    <div style="position:relative">${thumbHtml(sel?.cover || p.image)}<span class="badge" style="--c:${p.sourceColor}">${esc(p.sourceName)}</span></div>
    <div class="preview-fields">
      <label class="field full"><span>Title</span><input type="text" id="pvTitle" value="${esc(p.title)}"></label>
      <label class="field"><span>For</span>${personPicker('pvFor')}</label>
      <label class="field"><span>Qty</span><input type="number" id="pvQty" min="1" value="1"></label>
      <label class="field"><span>Creator</span><input type="text" id="pvCreator" value="${esc(p.creator)}"></label>
      <label class="field full"><span>Notes</span><input type="text" id="pvNotes" placeholder="Filament, colour, settings…"></label>
      ${p.profiles?.length ? `<div class="field full"><span>Print profile · ${p.profiles.length} on MakerWorld</span>${profileList(p.profiles, p.selectedProfile, 'pvProfile')}</div>` : ''}
      ${p.existingId ? `<div class="full notice">Already in your list — adding it again creates a second entry.</div>` : ''}
      ${p.warnings?.length && !p.image ? `<div class="full warn">Couldn't read all details from the site — you can fix the title yourself.</div>` : ''}
      <div class="full actions">
        <button class="btn primary" data-add="queue">${ICON.plus} Add to queue</button>
        <button class="btn" data-add="printing">Start printing now</button>
        <button class="btn ghost" data-add="cancel">Cancel</button>
        <span class="muted" style="align-self:center;font-size:12px">${auto ? 'Model files download automatically when possible.' : 'Drop the model file on the item afterwards to preview it.'}</span>
      </div>
    </div>`;
  el.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => addFromPreview(b.dataset.add)));
  el.querySelectorAll('input[name=pvProfile]').forEach((r) => r.addEventListener('change', () => {
    const keep = { title: $('#pvTitle').value, forWho: $('#pvFor').value, qty: $('#pvQty').value, creator: $('#pvCreator').value, notes: $('#pvNotes').value };
    p.selectedProfile = r.value;
    renderPreview();
    $('#pvTitle').value = keep.title; $('#pvFor').value = keep.forWho; $('#pvQty').value = keep.qty; $('#pvCreator').value = keep.creator; $('#pvNotes').value = keep.notes;
  }));
  $('#pvTitle').focus();
}

async function addFromPreview(kind) {
  if (kind === 'cancel') { state.preview = null; renderPreview(); return; }
  const p = state.preview;
  try {
    const item = await api('/api/items', {
      method: 'POST',
      body: {
        url: p.url, title: $('#pvTitle').value.trim() || p.title, image: p.image, creator: $('#pvCreator').value.trim(),
        forWho: $('#pvFor').value.trim(), quantity: +$('#pvQty').value || 1, notes: $('#pvNotes').value.trim(),
        status: kind, allowDuplicate: !!p.existingId, instanceId: p.selectedProfile || undefined,
      },
    });
    state.items.push(item);
    state.preview = null;
    $('#urlInput').value = '';
    renderPreview();
    renderBoard();
    toast(`Added “${item.title}”${item.forWho ? ` for ${item.forWho}` : ''}`);
    pollSoon();
  } catch (err) { toast(err.message, 'err'); }
}

// ------------------------------------------------------------------ queue: board
function renderFilters() {
  const present = [...new Set(state.items.map((i) => i.source))];
  const btns = [`<button data-f="all" class="${state.filter === 'all' ? 'on' : ''}">All</button>`]
    .concat(present.map((s) => `<button data-f="${s}" class="${state.filter === s ? 'on' : ''}"><i style="--c:${state.sources[s]?.color}"></i>${esc(state.sources[s]?.name || s)}</button>`));
  $('#sourceFilter').innerHTML = present.length > 1 ? btns.join('') : '';
  $$('#groupToggle button').forEach((b) => b.classList.toggle('on', b.dataset.g === state.group));
}
$('#sourceFilter').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  state.filter = b.dataset.f;
  renderBoard();
});
$('#groupToggle').addEventListener('click', (e) => {
  const b = e.target.closest('[data-g]');
  if (!b) return;
  state.group = b.dataset.g;
  store.set('mq-group', state.group);
  renderBoard();
});
$('#searchInput').addEventListener('input', (e) => { state.search = e.target.value.toLowerCase(); renderBoard(); });

function matches(i) {
  return (state.filter === 'all' || i.source === state.filter)
    && (!state.search || `${i.title} ${i.creator} ${i.forWho} ${i.notes} ${i.profile?.title || ''}`.toLowerCase().includes(state.search));
}
function sortFor(status) {
  return (a, b) => status === 'printed'
    ? new Date(b.printedAt || b.statusChangedAt) - new Date(a.printedAt || a.statusChangedAt)
    : (a.order ?? 0) - (b.order ?? 0);
}

function fileTag(it) {
  const n = (it.files || []).length;
  if (it.fileStatus === 'fetching') return `<span class="tag ok"><span class="spin"></span> fetching file</span>`;
  if (n) return `<span class="tag ok">${n} file${n > 1 ? 's' : ''}</span>`;
  if (it.fileStatus === 'error') return `<span class="tag warn" title="${esc(it.fileError)}">no file yet</span>`;
  return '';
}

function cardHtml(it, grouped) {
  const idx = ORDER.indexOf(it.status);
  const canPreview = (it.files || []).some((f) => PREVIEWABLE.test(f.name));
  const pf = primaryFile(it);
  const st = itemStats(it);
  return `
  <article class="card-item ${it.status}" draggable="true" data-id="${it.id}">
    <div style="position:relative">${thumbHtml(imgOf(it))}${srcBadge(it)}${it.quantity > 1 ? `<span class="qty">×${it.quantity}</span>` : ''}</div>
    <div class="ci-body">
      <div class="ci-title" title="${esc(it.title)}">${esc(it.title)}</div>
      <div class="ci-meta">${it.profile ? `${esc(it.profile.title)} · ` : it.creator ? `by ${esc(it.creator)} · ` : ''}${timeAgo(it.statusChangedAt || it.createdAt)}</div>
      ${st ? statLine({ prediction: st.prediction, weight: st.weight }) : ''}
      <div class="ci-tags">${it.forWho && !grouped ? `<span class="tag for" style="--pc:${personColor(it.forWho)}">${esc(it.forWho)}</span>` : ''}${fileTag(it)}</div>
      ${it.notes ? `<div class="ci-meta" title="${esc(it.notes)}">${esc(it.notes)}</div>` : ''}
      <div class="ci-foot">
        <button class="icon-btn sm" data-act="prev" title="Move back" ${idx === 0 ? 'disabled style="visibility:hidden"' : ''}>${ICON.left}</button>
        <button class="icon-btn sm" data-act="next" title="${idx < 2 ? `Move to ${STATUS[ORDER[idx + 1]]}` : ''}" ${idx === 2 ? 'disabled style="visibility:hidden"' : ''}>${ICON.right}</button>
        <span class="spacer"></span>
        ${canPreview ? `<button class="icon-btn sm" data-act="view" title="3D preview">${ICON.eye}</button>` : ''}
        ${pf ? `<a class="icon-btn sm" href="/files/${it.id}/${pf.id}?dl=1" title="Download ${esc(pf.name)}" data-act="link">${ICON.dl}</a>` : ''}
        <a class="icon-btn sm" href="${esc(it.url)}" target="_blank" rel="noopener" title="Open on ${esc(it.sourceName)}" data-act="link">${ICON.ext}</a>
      </div>
    </div>
  </article>`;
}

const EMPTY = { queue: 'Paste a link above or add from your collections.', printing: 'Drag something here when it hits the bed.', printed: 'Finished prints land here.' };

function colsHtml(list, person, grouped) {
  return `<div class="board">${ORDER.map((s) => {
    const inCol = list.filter((i) => i.status === s).sort(sortFor(s));
    const time = inCol.filter((i) => s !== 'printed').reduce((t, i) => t + (itemStats(i)?.prediction || 0) * (i.quantity || 1), 0);
    return `<div class="col" data-status="${s}" ${person != null ? `data-person="${esc(person)}"` : ''}>
      <div class="col-head"><span class="dot ${s === 'queue' ? 'q' : s === 'printing' ? 'p' : 'd'}"></span><h2>${STATUS[s]}</h2>
        ${time ? `<span class="col-time" title="Total estimated print time">${ICON.clock}${fmtDur(time)}</span>` : ''}
        <span class="count">${inCol.length}</span></div>
      <div class="col-body">${inCol.length ? inCol.map((i) => cardHtml(i, grouped)).join('') : `<div class="empty-col">${grouped ? '—' : EMPTY[s]}</div>`}</div>
    </div>`;
  }).join('')}</div>`;
}

function renderBoard() {
  renderFilters();
  refreshPeopleList();
  const vis = state.items.filter(matches);
  const board = $('#board');
  if (state.group !== 'person') {
    board.innerHTML = colsHtml(vis, null, false);
  } else {
    const names = people();
    const lanes = [...names, NOBODY].filter((n) => n !== NOBODY || vis.some((i) => !i.forWho) || !names.length);
    board.innerHTML = lanes.map((n) => {
      const mine = vis.filter((i) => (i.forWho || NOBODY).toLowerCase() === n.toLowerCase());
      const all = state.items.filter((i) => (i.forWho || NOBODY).toLowerCase() === n.toLowerCase());
      const open = all.filter((i) => i.status !== 'printed');
      const time = open.reduce((t, i) => t + (itemStats(i)?.prediction || 0) * (i.quantity || 1), 0);
      const grams = open.reduce((t, i) => t + (itemStats(i)?.weight || 0) * (i.quantity || 1), 0);
      const collapsed = state.collapsed.has(n);
      return `<section class="lane ${collapsed ? 'collapsed' : ''}" data-person="${esc(n)}" style="--pc:${personColor(n)}">
        <button class="lane-head" data-lane="${esc(n)}">
          ${avatar(n)}<h2>${n ? esc(n) : 'Not assigned'}</h2>
          <span class="lane-sum">${ORDER.map((s) => `<span title="${STATUS[s]}"><i class="dot ${s === 'queue' ? 'q' : s === 'printing' ? 'p' : 'd'}"></i>${all.filter((i) => i.status === s).length}</span>`).join('')}</span>
          ${time ? `<span class="lane-sum">${ICON.clock}${fmtDur(time)} left</span>` : ''}
          ${grams ? `<span class="lane-sum">${ICON.weight}${fmtG(grams)}</span>` : ''}
          <span class="chev">${ICON.down}</span>
        </button>
        ${collapsed ? '' : colsHtml(mine, n, true)}
      </section>`;
    }).join('') || '<div class="empty-state"><h3>Nothing here yet</h3></div>';
  }
  if (state.openId) renderDrawer();
}

$('#board').addEventListener('click', async (e) => {
  const lane = e.target.closest('[data-lane]');
  if (lane) {
    const n = lane.dataset.lane;
    state.collapsed.has(n) ? state.collapsed.delete(n) : state.collapsed.add(n);
    store.set('mq-collapsed', [...state.collapsed]);
    return renderBoard();
  }
  const card = e.target.closest('.card-item');
  if (!card) return;
  const it = state.items.find((i) => i.id === card.dataset.id);
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'link') return;
  e.preventDefault();
  if (act === 'prev' || act === 'next') {
    const ni = ORDER.indexOf(it.status) + (act === 'next' ? 1 : -1);
    return setStatus(it, ORDER[ni]);
  }
  if (act === 'view') return openViewer(it.id, it.files, it.files.indexOf(primaryFile(it)));
  openDrawer(it.id);
});

async function setStatus(it, status) {
  const prev = it.status;
  it.status = status;
  it.statusChangedAt = new Date().toISOString();
  if (status === 'printed') it.printedAt = it.statusChangedAt;
  it.order = status === 'printed' ? 0 : Math.max(0, ...state.items.filter((i) => i.status === status && i !== it).map((i) => i.order ?? 0)) + 1;
  renderBoard();
  try {
    Object.assign(it, await api(`/api/items/${it.id}`, { method: 'PATCH', body: { status, order: it.order } }));
    if (status === 'printed') toast(`Printed: ${it.title} 🎉`);
  } catch (err) {
    it.status = prev; renderBoard(); toast(err.message, 'err');
  }
}

// drag & drop between columns (and between people when grouped)
let dragId = null;
const marker = Object.assign(document.createElement('div'), { className: 'drop-marker' });
$('#board').addEventListener('dragstart', (e) => {
  const card = e.target.closest('.card-item');
  if (!card) return;
  dragId = card.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
  requestAnimationFrame(() => card.classList.add('dragging'));
});
$('#board').addEventListener('dragend', () => {
  dragId = null;
  marker.remove();
  $$('.dragging').forEach((c) => c.classList.remove('dragging'));
  $$('.col.drag-over').forEach((c) => c.classList.remove('drag-over'));
});
$('#board').addEventListener('dragover', (e) => {
  const col = e.target.closest('.col');
  if (!col || !dragId) return;
  e.preventDefault();
  $$('.col').forEach((c) => c.classList.toggle('drag-over', c === col));
  const body = $('.col-body', col);
  const cards = $$('.card-item:not(.dragging)', body);
  const after = cards.find((c) => e.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2);
  $('.empty-col', body)?.remove();
  if (after) body.insertBefore(marker, after); else body.append(marker);
});
$('#board').addEventListener('drop', async (e) => {
  const col = e.target.closest('.col');
  if (!col || !dragId) return;
  e.preventDefault();
  const status = col.dataset.status;
  const person = col.dataset.person; // undefined when not grouped
  const body = $('.col-body', col);
  const ids = [];
  for (const el of body.children) {
    if (el === marker) ids.push(dragId);
    else if (el.dataset?.id && el.dataset.id !== dragId) ids.push(el.dataset.id);
  }
  if (!ids.includes(dragId)) ids.push(dragId);
  for (const it of state.items) if (it.status === status && !ids.includes(it.id)) ids.push(it.id);
  const moved = state.items.find((i) => i.id === dragId);
  const changedStatus = moved.status !== status;
  const changedPerson = person != null && (moved.forWho || '') !== person;
  ids.forEach((id, i) => {
    const it = state.items.find((x) => x.id === id);
    it.order = i;
    if (it.status !== status) { it.status = status; it.statusChangedAt = new Date().toISOString(); if (status === 'printed') it.printedAt = it.statusChangedAt; }
  });
  if (changedPerson) moved.forWho = person;
  marker.remove();
  renderBoard();
  try {
    await api('/api/items/reorder', { method: 'POST', body: { status, ids, movedId: moved.id, forWho: changedPerson ? person : undefined } });
    if (changedPerson) toast(person ? `Now for ${person}` : 'Unassigned');
    else if (changedStatus && status === 'printed') toast(`Printed: ${moved.title} 🎉`);
  } catch (err) { toast(err.message, 'err'); refresh(); }
});

// ------------------------------------------------------------------ drawer (item details)
function openDrawer(id) {
  state.openId = id;
  state.drawerProfiles = null;
  renderDrawer(true);
  $('#drawerBackdrop').hidden = false;
  requestAnimationFrame(() => $('#drawer').classList.add('open'));
}
function closeDrawer() {
  state.openId = null;
  $('#drawer').classList.remove('open');
  $('#drawerBackdrop').hidden = true;
}
$('#drawerBackdrop').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !$('#viewer').hidden) return;
  if (!$('#modal').hidden) return closeModal();
  if (state.openId) closeDrawer();
});

function renderDrawer(force) {
  const it = state.items.find((i) => i.id === state.openId);
  if (!it) return closeDrawer();
  const d = $('#drawer');
  // don't wipe fields while the user is typing in them
  if (!force && d.contains(document.activeElement) && document.activeElement.matches('input, textarea')) { renderDrawerFiles(it); return; }
  const scroll = d.scrollTop;
  const canAuto = AUTO_SOURCES.includes(it.source);
  const pf = primaryFile(it);
  const stats = itemStats(it);
  d.innerHTML = `
    <div class="drawer-hero">${imgOf(it) ? `<img src="${esc(imgOf(it))}" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${srcBadge(it)}
      <button class="icon-btn" data-d="close" aria-label="Close">${ICON.close}</button></div>
    <div class="drawer-content">
      <div>
        <input class="title-input" data-field="title" value="${esc(it.title)}" type="text">
        <div class="muted">${it.creator ? `by ${esc(it.creator)} · ` : ''}added ${timeAgo(it.createdAt)} · <a href="${esc(it.url)}" target="_blank" rel="noopener">open on ${esc(it.sourceName)} ↗</a></div>
      </div>
      <div class="status-seg">${ORDER.map((s) => `<button data-status="${s}" class="${it.status === s ? 'on' : ''}"><span class="dot ${s === 'queue' ? 'q' : s === 'printing' ? 'p' : 'd'}"></span>${STATUS[s]}</button>`).join('')}</div>

      <div class="download-bar">
        ${pf ? `<a class="btn primary" href="/files/${it.id}/${pf.id}?dl=1">${ICON.dl} Download ${esc(pf.name.split('.').pop().toUpperCase())}</a>
                ${PREVIEWABLE.test(pf.name) ? `<button class="btn" data-view="${pf.id}">${ICON.eye} 3D preview</button>` : ''}`
             : it.fileStatus === 'fetching' ? `<button class="btn" disabled><span class="spin"></span> Downloading from ${esc(it.sourceName)}…</button>`
             : `<a class="btn" href="${esc(it.url)}" target="_blank" rel="noopener">${ICON.ext} Get it on ${esc(it.sourceName)}</a>`}
      </div>

      <div class="row2">
        <label class="field"><span>Qty</span><input type="number" min="1" data-field="quantity" value="${it.quantity || 1}"></label>
        <label class="field"><span>For</span>${personPicker('drFor', it.forWho)}</label>
      </div>
      <label class="field"><span>Notes</span><textarea data-field="notes" placeholder="Filament, colour, plate, settings…">${esc(it.notes)}</textarea></label>

      ${it.source === 'makerworld' ? `
        <div class="section-title">${ICON.printer} Print profile
          <span style="flex:1"></span>${state.drawerProfiles ? `<button class="btn ghost small" data-d="hideprofiles">Done</button>` : `<button class="btn ghost small" data-d="profiles">Change</button>`}</div>
        ${state.drawerProfiles === 'loading' ? '<div class="hint"><span class="spin"></span> Loading profiles…</div>'
          : state.drawerProfiles ? profileList(state.drawerProfiles, it.profile?.instanceId, 'drProfile')
          : it.profile ? `<div class="cur-profile"><b>${esc(it.profile.title)}</b>${statsPanel(it.profile)}</div>` : '<div class="hint">Default profile — press Change to pick one.</div>'}`
        : stats ? `<div class="section-title">${ICON.clock} Print stats</div>${statsPanel(stats)}` : ''}

      <div class="section-title">${ICON.cube} Model files</div>
      <div id="drawerFiles"></div>
      <div class="drawer-foot">
        <button class="btn danger small" data-d="delete">${ICON.trash} Remove</button>
        ${canAuto ? `<button class="btn small" data-d="refetch">Re-download files</button>` : ''}
      </div>
    </div>`;
  renderDrawerFiles(it);
  d.scrollTop = scroll;
}

function renderDrawerFiles(it) {
  const files = it.files || [];
  const box = $('#drawerFiles');
  if (!box) return;
  box.innerHTML = `
    ${it.fileStatus === 'fetching' ? `<div class="notice info"><span class="spin"></span>&nbsp; Downloading model files from ${esc(it.sourceName)}…</div>` : ''}
    ${it.fileStatus === 'error' && !files.length ? `<div class="notice">${esc(it.fileError)}</div>` : ''}
    <div class="files">${files.map((f) => `
      <div class="file-block">
        <div class="file-row">
          <span class="ext">${esc(f.name.split('.').pop())}</span>
          <span class="fname" title="${esc(f.name)}">${esc(f.name)}</span>
          <span class="fsize">${fmtSize(f.size)}</span>
          ${PREVIEWABLE.test(f.name) ? `<button class="icon-btn sm" data-view="${f.id}" title="3D preview">${ICON.eye}</button>` : ''}
          <a class="icon-btn sm" href="/files/${it.id}/${f.id}?dl=1" title="Download">${ICON.dl}</a>
          <button class="icon-btn sm" data-delfile="${f.id}" title="Delete file">${ICON.trash}</button>
        </div>
        ${f.stats && (f.stats.prediction || f.stats.volumeCm3 || f.stats.printer) && !(it.profile && f.instanceId === it.profile.instanceId)
          ? `<details class="file-stats"><summary>File details${f.stats.prediction ? ` · ${fmtDur(f.stats.prediction)} · ${fmtG(f.stats.weight)}` : ''}</summary>${statsPanel(f.stats)}</details>` : ''}
      </div>`).join('')}</div>
    <label class="dropzone" id="dropzone" style="margin-top:8px">
      <input type="file" multiple accept=".stl,.3mf,.obj,.step,.stp,.gcode,.ply,.zip" hidden id="fileInput">
      <b>Drop STL / 3MF / OBJ here</b> or click to upload
    </label>`;
}

$('#drawer').addEventListener('click', async (e) => {
  const it = state.items.find((i) => i.id === state.openId);
  if (!it) return;
  const t = e.target.closest('[data-d],[data-status],[data-view],[data-delfile]');
  if (!t) return;
  if (t.dataset.d === 'close') return closeDrawer();
  if (t.dataset.status) return setStatus(it, t.dataset.status);
  if (t.dataset.view) return openViewer(it.id, it.files, it.files.findIndex((f) => f.id === t.dataset.view));
  if (t.dataset.delfile) {
    if (!confirm('Delete this file?')) return;
    Object.assign(it, await api(`/api/items/${it.id}/files/${t.dataset.delfile}`, { method: 'DELETE' }));
    return renderBoard();
  }
  if (t.dataset.d === 'profiles') {
    state.drawerProfiles = 'loading';
    renderDrawer(true);
    try { state.drawerProfiles = (await api(`/api/items/${it.id}/profiles`)).profiles; }
    catch (err) { state.drawerProfiles = null; toast(err.message, 'err'); }
    return renderDrawer(true);
  }
  if (t.dataset.d === 'hideprofiles') { state.drawerProfiles = null; return renderDrawer(true); }
  if (t.dataset.d === 'delete') {
    if (!confirm(`Remove “${it.title}” and its files?`)) return;
    await api(`/api/items/${it.id}`, { method: 'DELETE' });
    state.items = state.items.filter((i) => i !== it);
    closeDrawer();
    renderBoard();
    toast('Removed');
  }
  if (t.dataset.d === 'refetch') {
    Object.assign(it, await api(`/api/items/${it.id}/fetch-files`, { method: 'POST' }));
    renderBoard();
    pollSoon();
  }
});

$('#drawer').addEventListener('change', async (e) => {
  const it = state.items.find((i) => i.id === state.openId);
  if (!it) return;
  if (e.target.name === 'drProfile') {
    try {
      Object.assign(it, await api(`/api/items/${it.id}`, { method: 'PATCH', body: { instanceId: e.target.value } }));
      state.drawerProfiles = null;
      toast(`Profile: ${it.profile.title}`);
      renderBoard();
      pollSoon();
    } catch (err) { toast(err.message, 'err'); }
    return;
  }
  const f = e.target.id === 'drFor' ? 'forWho' : e.target.dataset.field;
  if (f) {
    try { Object.assign(it, await api(`/api/items/${it.id}`, { method: 'PATCH', body: { [f]: e.target.value } })); renderBoard(); }
    catch (err) { toast(err.message, 'err'); }
  }
  if (e.target.id === 'fileInput') uploadFiles(it, e.target.files);
});

$('#drawer').addEventListener('dragover', (e) => { const z = e.target.closest('#dropzone'); if (z) { e.preventDefault(); z.classList.add('over'); } });
$('#drawer').addEventListener('dragleave', (e) => e.target.closest('#dropzone')?.classList.remove('over'));
$('#drawer').addEventListener('drop', (e) => {
  const z = e.target.closest('#dropzone');
  if (!z) return;
  e.preventDefault();
  z.classList.remove('over');
  uploadFiles(state.items.find((i) => i.id === state.openId), e.dataTransfer.files);
});

async function uploadFiles(it, files) {
  for (const file of files) {
    const z = $('#dropzone');
    if (z) z.innerHTML = `<span class="spin"></span>&nbsp; Uploading ${esc(file.name)}…`;
    try {
      Object.assign(it, await api(`/api/items/${it.id}/files`, { method: 'PUT', body: file, headers: { 'X-Filename': encodeURIComponent(file.name) } }));
      toast(`Uploaded ${file.name}`);
    } catch (err) { toast(err.message, 'err'); }
  }
  renderBoard();
  renderDrawer(true);
}

// ------------------------------------------------------------------ modal (add from collections)
function openModal(html) {
  const m = $('#modal');
  $('.modal', m).innerHTML = html;
  m.hidden = false;
}
function closeModal() { $('#modal').hidden = true; }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-m=close]')) closeModal(); });

// ------------------------------------------------------------------ polling (keeps several devices in sync)
let pollTimer;
async function refresh() {
  try {
    const fresh = await api('/api/items');
    const sig = (a) => JSON.stringify(a.map((i) => [i.id, i.status, i.order, i.updatedAt, i.fileStatus, i.thumb, i.forWho]));
    if (sig(fresh) !== sig(state.items) && !dragId) { state.items = fresh; renderBoard(); }
  } catch {}
  clearTimeout(pollTimer);
  pollTimer = setTimeout(refresh, state.items.some((i) => i.fileStatus === 'fetching' || (!i.thumb && i.image)) ? 2500 : 12000);
}
function pollSoon() { clearTimeout(pollTimer); pollTimer = setTimeout(refresh, 1500); }

// ------------------------------------------------------------------ collections
async function loadCollections() {
  $('#myColls').innerHTML = '<div class="side-msg"><span class="spin"></span> Loading…</div>';
  $('#collMain').innerHTML = skeletons();
  try {
    state.colls = await api('/api/makerworld/collections');
  } catch (err) {
    state.colls = { mine: [], saved: [], error: err.message };
  }
  renderCollSide();
  const first = state.activeColl || state.colls.mine[0]?.id || state.colls.saved[0]?.id;
  if (first) openCollection(first); else renderCollMain();
}

function collBtn(c, removable) {
  return `<button class="coll-btn ${state.activeColl === c.id ? 'on' : ''}" data-coll="${c.id}">
    <span class="cv" style="${c.cover ? `background-image:url('${esc(c.cover)}')` : ''}">${c.cover ? '' : ICON.folder}</span>
    <span class="nm">${esc(c.name)}</span>
    ${c.count != null ? `<span class="ct">${c.count}</span>` : ''}
    ${removable ? `<span class="icon-btn sm x" data-unpin="${c.id}" title="Unpin">${ICON.close}</span>` : ''}
  </button>`;
}

function renderCollSide() {
  const c = state.colls;
  $('#myColls').innerHTML = c.mine.length
    ? c.mine.map((x) => collBtn(x)).join('')
    : `<div class="side-msg">${c.hasToken === false ? 'Add your MakerWorld token in <a href="#settings">Settings</a> to see your collections.' : esc(c.error || 'No collections found.')}</div>`;
  $('#savedColls').innerHTML = c.saved.length ? c.saved.map((x) => collBtn(x, true)).join('') : '<div class="side-msg">Pin any public collection by its link.</div>';
}

$('#view-collections').addEventListener('click', async (e) => {
  const un = e.target.closest('[data-unpin]');
  if (un) {
    e.stopPropagation();
    await api(`/api/makerworld/collections/saved/${un.dataset.unpin}`, { method: 'DELETE' });
    state.colls.saved = state.colls.saved.filter((c) => c.id !== un.dataset.unpin);
    if (state.activeColl === un.dataset.unpin) { state.activeColl = null; state.designs = []; }
    renderCollSide(); renderCollMain();
    return;
  }
  const b = e.target.closest('[data-coll]');
  if (b) return openCollection(b.dataset.coll);
  const add = e.target.closest('[data-adddesign]');
  if (add) return openAddDesign(add.dataset.adddesign);
  if (e.target.closest('[data-more]')) return loadMoreDesigns();
  if (e.target.closest('[data-reloadcolls]')) { state.colls = null; loadCollections(); }
});

$('#addCollForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#collUrl').value.trim();
  if (!url) return;
  try {
    const c = await api('/api/makerworld/collections/saved', { method: 'POST', body: { url } });
    state.colls.saved = state.colls.saved.filter((x) => x.id !== c.id).concat(c);
    $('#collUrl').value = '';
    renderCollSide();
    openCollection(c.id);
  } catch (err) { toast(err.message, 'err'); }
});

function collById(id) { return [...(state.colls?.mine || []), ...(state.colls?.saved || [])].find((c) => c.id === id); }

async function openCollection(id) {
  state.activeColl = id;
  state.designs = [];
  state.designOffset = 0;
  state.designTotal = null;
  renderCollSide();
  $('#collMain').innerHTML = headerHtml() + skeletons();
  await loadMoreDesigns(true);
}

async function loadMoreDesigns(first) {
  const id = state.activeColl;
  const btn = $('[data-more]');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Loading'; }
  try {
    const r = await api(`/api/makerworld/collections/${id}/designs?offset=${state.designOffset}`);
    if (id !== state.activeColl) return;
    state.designs.push(...r.designs);
    state.designOffset += r.designs.length;
    state.designTotal = r.total ?? (r.designs.length < 24 ? state.designs.length : null);
    state.designsDone = r.designs.length < 24 || (r.total != null && state.designs.length >= r.total);
    state.collError = null;
  } catch (err) {
    state.collError = err.message;
    if (!first) toast(err.message, 'err');
  }
  renderCollMain();
}

const headerHtml = () => {
  const c = collById(state.activeColl);
  return `<div class="coll-header"><div><h2>${esc(c?.name || 'Collection')}</h2>
    <div class="muted">${state.designTotal != null ? `${state.designTotal} models` : ''} · <a href="https://makerworld.com/en/collections/${state.activeColl}" target="_blank" rel="noopener">open on MakerWorld ↗</a></div></div>
    <span style="flex:1"></span><button class="btn small ghost" data-reloadcolls>Refresh</button></div>`;
};
const skeletons = () => `<div class="grid">${'<div class="skeleton"></div>'.repeat(8)}</div>`;

function designHtml(d) {
  const st = d.status;
  return `<div class="design">
    <a href="${esc(d.url)}" target="_blank" rel="noopener" style="position:relative;display:block">${thumbHtml(d.cover)}</a>
    <div class="d-body">
      <div class="d-title" title="${esc(d.title)}">${esc(d.title)}</div>
      <div class="d-meta">${d.creator ? `by ${esc(d.creator)}` : ''}${d.downloads != null ? ` · ${Number(d.downloads).toLocaleString()} downloads` : ''}</div>
      <div class="d-actions">
        ${st ? `<button class="btn small" disabled>${STATUS[st]} ✓</button>` : `<button class="btn small primary" data-adddesign="${d.id}">${ICON.plus} Add to queue</button>`}
      </div>
    </div></div>`;
}

function renderCollMain() {
  const m = $('#collMain');
  if (!state.activeColl) {
    m.innerHTML = `<div class="empty-state">${ICON.folder}<h3>Pick a collection</h3>
      <p>${state.colls?.hasToken ? 'Choose one on the left.' : 'Connect your MakerWorld account in <a href="#settings">Settings</a>, or pin a public collection by pasting its link on the left.'}</p></div>`;
    return;
  }
  if (state.collError && !state.designs.length) {
    m.innerHTML = headerHtml() + `<div class="empty-state"><h3>Couldn't load this collection</h3><p>${esc(state.collError)}</p></div>`;
    return;
  }
  m.innerHTML = headerHtml() + (state.designs.length ? `<div class="grid">${state.designs.map(designHtml).join('')}</div>` : `<div class="empty-state"><h3>This collection is empty</h3></div>`)
    + (!state.designsDone && state.designs.length ? `<div class="more"><button class="btn" data-more>Load more</button></div>` : '');
}

// "Add to queue" from a collection: pick the print profile and the person first
async function openAddDesign(id) {
  const d = state.designs.find((x) => x.id === id);
  openModal(`<div class="modal-head">${thumbHtml(d.cover, 'mthumb')}<div><h3>${esc(d.title)}</h3><div class="muted">${d.creator ? `by ${esc(d.creator)}` : ''}</div></div>
      <button class="icon-btn" data-m="close" aria-label="Close">${ICON.close}</button></div>
    <div class="modal-body"><div class="hint"><span class="spin"></span> Loading print profiles…</div></div>`);
  let profiles = [], selected = null;
  try { ({ profiles, selected } = await api(`/api/makerworld/designs/${id}/profiles`)); }
  catch (err) { toast(err.message, 'err'); }
  if ($('#modal').hidden) return;
  $('#modal .modal-body').innerHTML = `
    <div class="row2 mrow">
      <label class="field"><span>Qty</span><input type="number" id="mdQty" min="1" value="1"></label>
      <label class="field"><span>For</span>${personPicker('mdFor')}</label>
    </div>
    <div class="field"><span>Print profile${profiles.length ? ` · ${profiles.length}` : ''}</span>${profileList(profiles, selected, 'mdProfile')}</div>
    <div class="modal-actions">
      <button class="btn ghost" data-m="close">Cancel</button>
      <button class="btn primary" id="mdAdd">${ICON.plus} Add to queue</button>
    </div>`;
  $$('#modal input[name=mdProfile]').forEach((r) => r.addEventListener('change', () => {
    $$('#modal .profile').forEach((l) => l.classList.toggle('on', l.contains(r) ));
  }));
  $('#mdAdd').addEventListener('click', async () => {
    const btn = $('#mdAdd');
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Adding';
    try {
      const item = await api('/api/items', {
        method: 'POST',
        body: {
          url: d.url, title: d.title, image: d.cover, creator: d.creator,
          instanceId: $('#modal input[name=mdProfile]:checked')?.value, forWho: $('#mdFor').value.trim(), quantity: +$('#mdQty').value || 1,
        },
      });
      state.items.push(item);
      d.status = 'queue';
      renderBoard();
      closeModal();
      toast(`Queued “${d.title}”${item.forWho ? ` for ${item.forWho}` : ''}`);
      pollSoon();
    } catch (err) {
      if (err.status === 409) { d.status = err.data?.item?.status || 'queue'; closeModal(); toast(err.message, 'err'); }
      else { toast(err.message, 'err'); btn.disabled = false; btn.innerHTML = `${ICON.plus} Add to queue`; }
    }
    renderCollMain();
  });
}
// radio cards: keep the highlight in sync everywhere
document.addEventListener('change', (e) => {
  if (e.target.matches('.profile input[type=radio]')) {
    const group = e.target.closest('.profiles');
    $$('.profile', group).forEach((l) => l.classList.toggle('on', l.contains(e.target)));
  }
});

// ------------------------------------------------------------------ settings
async function loadSettings() {
  const s = await api('/api/settings');
  $('#mwToken').value = '';
  $('#tvToken').value = '';
  $('#mwToken').placeholder = s.makerworldToken ? `Saved (${s.makerworldToken}) — paste to replace` : 'Paste token…';
  $('#tvToken').placeholder = s.thingiverseToken ? `Saved (${s.thingiverseToken}) — paste to replace` : 'Paste token…';
  $('#mwTokenState').textContent = s.makerworldFromEnv ? 'Set through the MAKERWORLD_TOKEN environment variable.' : s.makerworldToken ? 'Token saved.' : 'Not connected.';
  $('#mwTokenState').className = 'hint' + (s.makerworldToken ? ' ok' : '');
  $('#tvTokenState').textContent = s.thingiverseFromEnv ? 'Set through THINGIVERSE_TOKEN.' : s.thingiverseToken ? 'Token saved.' : 'Not set.';
  $('#tvTokenState').className = 'hint' + (s.thingiverseToken ? ' ok' : '');
}
$('#saveSettings').addEventListener('click', async () => {
  const body = {};
  if ($('#mwToken').value.trim()) body.makerworldToken = $('#mwToken').value.trim();
  if ($('#tvToken').value.trim()) body.thingiverseToken = $('#tvToken').value.trim();
  if (!Object.keys(body).length) return toast('Nothing to save — paste a token first', 'err');
  await api('/api/settings', { method: 'PUT', body });
  toast('Settings saved');
  state.colls = null;
  loadSettings();
});

// ------------------------------------------------------------------ boot
(async function boot() {
  state.sources = await api('/api/sources').catch(() => ({}));
  route();
  try { state.items = await api('/api/items'); } catch (err) { toast(err.message, 'err'); }
  renderBoard();
  refresh();
})();
