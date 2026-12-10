// Tiny JSON-file store. Everything lives under DATA_DIR so a single Docker volume keeps it all.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const FILES_DIR = path.join(DATA_DIR, 'files');
export const THUMBS_DIR = path.join(DATA_DIR, 'thumbs');
const DB_FILE = path.join(DATA_DIR, 'db.json');

for (const d of [DATA_DIR, FILES_DIR, THUMBS_DIR]) fs.mkdirSync(d, { recursive: true });

const empty = () => ({ items: [], settings: { makerworldToken: '', thingiverseToken: '', savedCollections: [] } });

let db = empty();
try {
  if (fs.existsSync(DB_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db = { ...empty(), ...parsed, settings: { ...empty().settings, ...(parsed.settings || {}) } };
  }
} catch (e) {
  console.error('[store] could not read db.json, starting fresh (old file kept as db.json.bak):', e.message);
  try { fs.copyFileSync(DB_FILE, DB_FILE + '.bak'); } catch {}
}

let writeTimer = null;
export function save() {
  clearTimeout(writeTimer);
  writeTimer = setTimeout(flush, 50);
}
export function flush() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

export const newId = () => crypto.randomBytes(6).toString('hex');

export const items = {
  all: () => db.items,
  get: (id) => db.items.find((i) => i.id === id),
  findBySource: (source, sourceId) =>
    sourceId ? db.items.find((i) => i.source === source && String(i.sourceId) === String(sourceId)) : undefined,
  add(item) { db.items.push(item); save(); return item; },
  update(id, patch) {
    const it = items.get(id);
    if (!it) return null;
    Object.assign(it, patch, { updatedAt: new Date().toISOString() });
    save();
    return it;
  },
  remove(id) {
    const idx = db.items.findIndex((i) => i.id === id);
    if (idx < 0) return false;
    const [it] = db.items.splice(idx, 1);
    fs.rmSync(path.join(FILES_DIR, it.id), { recursive: true, force: true });
    if (it.thumb) fs.rmSync(path.join(THUMBS_DIR, path.basename(it.thumb)), { force: true });
    save();
    return true;
  },
};

export const settings = {
  get: () => db.settings,
  // env vars win when set, so tokens can live in docker-compose instead of the UI
  makerworldToken: () => process.env.MAKERWORLD_TOKEN || db.settings.makerworldToken || '',
  thingiverseToken: () => process.env.THINGIVERSE_TOKEN || db.settings.thingiverseToken || '',
  update(patch) { Object.assign(db.settings, patch); save(); return db.settings; },
};

process.on('SIGTERM', () => { try { flush(); } catch {} process.exit(0); });
process.on('SIGINT', () => { try { flush(); } catch {} process.exit(0); });
