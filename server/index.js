import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { items, settings, newId, FILES_DIR, THUMBS_DIR, DATA_DIR } from './store.js';
import {
  SOURCES, detect, resolve, fetchModelFiles, download, safeName, HttpError,
  mwMyCollections, mwCollectionDesigns, mwCollectionInfo, parseCollectionUrl, mwProfiles, pickProfile,
} from './sources.js';
import { fileStats } from './stats.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 8080;
const STATUSES = ['queue', 'printing', 'printed'];
const MAX_UPLOAD = `${Number(process.env.MAX_FILE_MB) || 300}mb`;

const app = express();
app.disable('x-powered-by');

// ---------- optional basic auth (set AUTH_USER + AUTH_PASS)
if (process.env.AUTH_USER && process.env.AUTH_PASS) {
  const expected = 'Basic ' + Buffer.from(`${process.env.AUTH_USER}:${process.env.AUTH_PASS}`).toString('base64');
  app.use((req, res, next) => {
    if (req.path === '/api/health' || req.headers.authorization === expected) return next();
    res.set('WWW-Authenticate', 'Basic realm="MakerQueue"').status(401).send('Authentication required');
  });
}

app.use(express.json({ limit: '1mb' }));

// ---------- static: app + vendored three.js / fflate (no CDN needed)
app.use('/vendor/three', express.static(path.join(ROOT, 'node_modules/three'), { maxAge: '30d' }));
app.use('/vendor/fflate', express.static(path.join(ROOT, 'node_modules/fflate'), { maxAge: '30d' }));
app.use('/thumbs', express.static(THUMBS_DIR, { maxAge: '7d' }));
app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- helpers
const publicItem = (it) => ({ ...it, sourceName: SOURCES[it.source]?.name, sourceColor: SOURCES[it.source]?.color });

async function cacheThumb(item) {
  if (!item.image || item.thumb) return;
  try {
    const { buf, type } = await download(item.image, { Referer: new URL(item.url).origin + '/' });
    if (!/^image\//.test(type) && buf.length < 100) return;
    const ext = (type.match(/image\/(png|webp|gif|jpe?g|avif)/) || [, 'jpg'])[1].replace('jpeg', 'jpg');
    const name = `${item.id}.${ext}`;
    fs.writeFileSync(path.join(THUMBS_DIR, name), buf);
    items.update(item.id, { thumb: `/thumbs/${name}` });
  } catch (e) {
    console.warn(`[thumb] ${item.id}: ${e.message}`);
  }
}

function storeFile(item, name, buf, origin, extra = {}) {
  const dir = path.join(FILES_DIR, item.id);
  fs.mkdirSync(dir, { recursive: true });
  let base = safeName(name);
  // avoid clobbering a file with the same name
  const existing = new Set((item.files || []).map((f) => f.name));
  if (existing.has(base)) {
    const ext = path.extname(base);
    let n = 2;
    while (existing.has(`${path.basename(base, ext)} (${n})${ext}`)) n++;
    base = `${path.basename(base, ext)} (${n})${ext}`;
  }
  const id = newId();
  fs.writeFileSync(path.join(dir, id), buf);
  const rec = { id, name: base, size: buf.length, origin, addedAt: new Date().toISOString(), stats: fileStats(base, buf), ...extra };
  items.update(item.id, { files: [...(item.files || []), rec] });
  return rec;
}

// one download at a time so we stay polite with the sites
let chain = Promise.resolve();
function queueFileFetch(itemId) {
  items.update(itemId, { fileStatus: 'fetching', fileError: '' });
  chain = chain.then(async () => {
    const it = items.get(itemId);
    if (!it) return;
    if (it.source === 'makerworld' && it.profile?.instanceId && (it.files || []).some((f) => f.instanceId === it.profile.instanceId)) {
      items.update(itemId, { fileStatus: 'done', fileError: '' });
      return;
    }
    try {
      const files = await fetchModelFiles(it);
      for (const f of files) storeFile(items.get(itemId), f.name, f.buf, 'auto', f.instanceId ? { instanceId: f.instanceId } : {});
      items.update(itemId, { fileStatus: 'done', fileError: '' });
      console.log(`[files] ${it.title}: ${files.length} file(s)`);
    } catch (e) {
      items.update(itemId, { fileStatus: 'error', fileError: e.message });
      console.warn(`[files] ${it.title}: ${e.message}`);
    }
  });
}

// ---------- API
app.get('/api/health', (req, res) => res.json({ ok: true }));
app.get('/api/sources', (req, res) => res.json(SOURCES));

app.get('/api/items', (req, res) => res.json(items.all().map(publicItem)));

app.post('/api/resolve', wrap(async (req, res) => {
  const meta = await resolve(req.body.url);
  const dup = items.findBySource(meta.source, meta.sourceId);
  res.json({ ...meta, sourceName: SOURCES[meta.source].name, sourceColor: SOURCES[meta.source].color, existingId: dup?.id || null });
}));

app.post('/api/items', wrap(async (req, res) => {
  const b = req.body || {};
  if (!b.url) throw new HttpError(400, 'A link is required');
  const d = detect(b.url);
  const dup = items.findBySource(d.source, d.sourceId);
  if (dup && !b.allowDuplicate) return res.status(409).json({ error: `“${dup.title}” is already in your list`, item: publicItem(dup) });

  // client may pass metadata it already resolved; otherwise look it up now
  const meta = b.title ? { ...d, title: b.title, image: b.image || '', creator: b.creator || '' } : await resolve(b.url);
  let profile = null;
  if (d.source === 'makerworld') {
    try {
      const profiles = meta.profiles || (await mwProfiles(d.sourceId)).profiles;
      profile = pickProfile(profiles, b.instanceId || d.profileId);
    } catch (e) { console.warn(`[profiles] ${d.sourceId}: ${e.message}`); }
  }
  const status = STATUSES.includes(b.status) ? b.status : 'queue';
  const now = new Date().toISOString();
  const minOrder = Math.min(0, ...items.all().filter((i) => i.status === status).map((i) => i.order ?? 0));
  const item = items.add({
    id: newId(),
    url: meta.url, source: meta.source, sourceId: meta.sourceId, profileId: meta.profileId || null, profile,
    title: String(meta.title).slice(0, 200), creator: meta.creator || '', image: meta.image || '', thumb: '',
    status, order: b.position === 'top' ? minOrder - 1 : Date.now(),
    quantity: Math.max(1, Number(b.quantity) || 1), forWho: String(b.forWho || '').trim(), notes: b.notes || '',
    files: [], fileStatus: 'idle', fileError: '',
    createdAt: now, updatedAt: now, statusChangedAt: now,
  });
  res.status(201).json(publicItem(item));
  cacheThumb(item);
  if (b.fetchFiles !== false && ['makerworld', 'printables', 'thingiverse'].includes(item.source)) queueFileFetch(item.id);
}));

app.patch('/api/items/:id', wrap(async (req, res) => {
  const it = items.get(req.params.id);
  if (!it) return res.status(404).json({ error: 'Not found' });
  const patch = {};
  let refetch = false;
  if (req.body.instanceId && it.source === 'makerworld' && req.body.instanceId !== it.profile?.instanceId) {
    const { profiles } = await mwProfiles(it.sourceId);
    const p = profiles.find((x) => x.instanceId === String(req.body.instanceId));
    if (!p) throw new HttpError(404, 'That print profile no longer exists');
    patch.profile = p;
    patch.url = `https://makerworld.com/en/models/${it.sourceId}${p.profileId ? `#profileId-${p.profileId}` : ''}`;
    // drop files auto-downloaded for another profile; uploads are kept
    const drop = (it.files || []).filter((f) => f.origin === 'auto' && f.instanceId && f.instanceId !== p.instanceId);
    for (const f of drop) fs.rmSync(path.join(FILES_DIR, it.id, f.id), { force: true });
    patch.files = (it.files || []).filter((f) => !drop.includes(f));
    refetch = !patch.files.some((f) => f.instanceId === p.instanceId);
  }
  for (const k of ['title', 'notes', 'forWho', 'creator']) if (typeof req.body[k] === 'string') patch[k] = req.body[k].trim().slice(0, 2000);
  if (req.body.quantity != null) patch.quantity = Math.max(1, Number(req.body.quantity) || 1);
  if (req.body.order != null) patch.order = Number(req.body.order);
  if (req.body.status && req.body.status !== it.status) {
    if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Bad status' });
    patch.status = req.body.status;
    patch.statusChangedAt = new Date().toISOString();
    if (req.body.status === 'printed') patch.printedAt = patch.statusChangedAt;
  }
  items.update(it.id, patch);
  if (refetch) queueFileFetch(it.id);
  res.json(publicItem(items.get(it.id)));
}));

app.get('/api/items/:id/profiles', wrap(async (req, res) => {
  const it = items.get(req.params.id);
  if (!it) return res.status(404).json({ error: 'Not found' });
  if (it.source !== 'makerworld') return res.json({ profiles: [], selected: null });
  const { profiles } = await mwProfiles(it.sourceId);
  res.json({ profiles, selected: it.profile?.instanceId || pickProfile(profiles, it.profileId)?.instanceId || null });
}));

app.get('/api/makerworld/designs/:id/profiles', wrap(async (req, res) => {
  const { profiles } = await mwProfiles(req.params.id);
  res.json({ profiles, selected: pickProfile(profiles)?.instanceId || null });
}));

app.get('/api/people', (req, res) => {
  const set = new Map();
  for (const i of items.all()) if (i.forWho) set.set(i.forWho.toLowerCase(), i.forWho);
  res.json([...set.values()].sort((a, b) => a.localeCompare(b)));
});

app.post('/api/items/reorder', (req, res) => {
  const { status, ids, movedId, forWho } = req.body || {};
  if (movedId && typeof forWho === 'string' && items.get(movedId)) items.update(movedId, { forWho: forWho.trim() });
  if (!STATUSES.includes(status) || !Array.isArray(ids)) return res.status(400).json({ error: 'status and ids required' });
  ids.forEach((id, i) => {
    const it = items.get(id);
    if (!it) return;
    const patch = { order: i };
    if (it.status !== status) Object.assign(patch, { status, statusChangedAt: new Date().toISOString(), ...(status === 'printed' ? { printedAt: new Date().toISOString() } : {}) });
    items.update(id, patch);
  });
  res.json({ ok: true });
});

app.delete('/api/items/:id', (req, res) => {
  if (!items.remove(req.params.id)) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true });
});

app.post('/api/items/:id/fetch-files', (req, res) => {
  const it = items.get(req.params.id);
  if (!it) return res.status(404).json({ error: 'Not found' });
  queueFileFetch(it.id);
  res.json(publicItem(items.get(it.id)));
});

app.put('/api/items/:id/files', express.raw({ type: () => true, limit: MAX_UPLOAD }), (req, res) => {
  const it = items.get(req.params.id);
  if (!it) return res.status(404).json({ error: 'Not found' });
  const name = decodeURIComponent(req.get('x-filename') || 'upload.stl');
  if (!/\.(stl|3mf|obj|step|stp|gcode|ply|zip)$/i.test(name)) return res.status(400).json({ error: 'Supported: STL, 3MF, OBJ (preview) and STEP, G-code, PLY, ZIP (storage only)' });
  if (!req.body?.length) return res.status(400).json({ error: 'Empty file' });
  storeFile(it, name, req.body, 'upload');
  if (it.fileStatus !== 'done') items.update(it.id, { fileStatus: 'done', fileError: '' });
  res.status(201).json(publicItem(items.get(it.id)));
});

app.delete('/api/items/:id/files/:fileId', (req, res) => {
  const it = items.get(req.params.id);
  if (!it) return res.status(404).json({ error: 'Not found' });
  fs.rmSync(path.join(FILES_DIR, it.id, path.basename(req.params.fileId)), { force: true });
  res.json(publicItem(items.update(it.id, { files: (it.files || []).filter((f) => f.id !== req.params.fileId) })));
});

app.get('/files/:itemId/:fileId', (req, res) => {
  const it = items.get(req.params.itemId);
  const f = it?.files?.find((x) => x.id === req.params.fileId);
  if (!f) return res.status(404).send('Not found');
  const p = path.join(FILES_DIR, it.id, f.id);
  if (req.query.dl) res.attachment(f.name);
  res.type('application/octet-stream').sendFile(p);
});

// ---------- settings
const maskTok = (t) => (t ? `${t.slice(0, 4)}…${t.slice(-4)}` : '');
app.get('/api/settings', (req, res) => {
  const s = settings.get();
  res.json({
    makerworldToken: maskTok(settings.makerworldToken()), makerworldFromEnv: !!process.env.MAKERWORLD_TOKEN,
    thingiverseToken: maskTok(settings.thingiverseToken()), thingiverseFromEnv: !!process.env.THINGIVERSE_TOKEN,
    savedCollections: s.savedCollections || [],
  });
});
app.put('/api/settings', (req, res) => {
  const patch = {};
  for (const k of ['makerworldToken', 'thingiverseToken']) {
    if (typeof req.body[k] === 'string') patch[k] = req.body[k].trim().replace(/^Bearer\s+/i, '');
  }
  settings.update(patch);
  res.json({ ok: true });
});

// ---------- MakerWorld collections
app.get('/api/makerworld/collections', wrap(async (req, res) => {
  const saved = settings.get().savedCollections || [];
  let mine = [], error = null;
  try { mine = await mwMyCollections(); } catch (e) { error = e.message; }
  res.json({ mine, saved, error, hasToken: !!settings.makerworldToken() });
}));

app.post('/api/makerworld/collections/saved', wrap(async (req, res) => {
  const id = parseCollectionUrl(req.body.url);
  if (!id) throw new HttpError(400, 'Paste a MakerWorld collection link like makerworld.com/en/collections/12345-name');
  const info = await mwCollectionInfo(id);
  const saved = (settings.get().savedCollections || []).filter((c) => c.id !== id);
  saved.push(info);
  settings.update({ savedCollections: saved });
  res.json(info);
}));

app.delete('/api/makerworld/collections/saved/:id', (req, res) => {
  settings.update({ savedCollections: (settings.get().savedCollections || []).filter((c) => c.id !== req.params.id) });
  res.json({ ok: true });
});

app.get('/api/makerworld/collections/:id/designs', wrap(async (req, res) => {
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const r = await mwCollectionDesigns(req.params.id, offset, 24);
  const queued = new Map(items.all().filter((i) => i.source === 'makerworld').map((i) => [String(i.sourceId), i.status]));
  r.designs = r.designs.map((d) => ({ ...d, status: queued.get(d.id) || null }));
  res.json(r);
}));

// ---------- errors + SPA fallback
app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown endpoint' }));
app.use((err, req, res, next) => {
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.type === 'entity.too.large' ? 'File is too large' : err.message || 'Something went wrong' });
});
app.get('*', (req, res) => res.sendFile(path.join(ROOT, 'public/index.html')));

// add stats to files stored before stats existed
for (const it of items.all()) {
  let changed = false;
  const files = (it.files || []).map((f) => {
    if (f.stats !== undefined) return f;
    changed = true;
    try { return { ...f, stats: fileStats(f.name, fs.readFileSync(path.join(FILES_DIR, it.id, f.id))) }; } catch { return { ...f, stats: null }; }
  });
  if (changed) items.update(it.id, { files });
}

// resume downloads that were interrupted by a restart
for (const it of items.all()) if (it.fileStatus === 'fetching') queueFileFetch(it.id);

app.listen(PORT, () => console.log(`MakerQueue listening on :${PORT} (data in ${DATA_DIR})`));
