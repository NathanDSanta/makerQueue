// Link detection, metadata lookup and model-file fetching for the popular 3D model sites.
import { settings } from './store.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_FILE_BYTES = (Number(process.env.MAX_FILE_MB) || 300) * 1024 * 1024;

export const SOURCES = {
  makerworld: { name: 'MakerWorld', color: '#00ae42' },
  printables: { name: 'Printables', color: '#fa6831' },
  thingiverse: { name: 'Thingiverse', color: '#248bfb' },
  thangs: { name: 'Thangs', color: '#8b5cf6' },
  cults3d: { name: 'Cults3D', color: '#e8475f' },
  other: { name: 'Link', color: '#8a8f98' },
};

// ---------------------------------------------------------------- http helpers
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function http(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout || 20000);
  try {
    const res = await fetch(url, {
      ...opts,
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...(opts.headers || {}) },
    });
    return res;
  } finally {
    clearTimeout(t);
  }
}

async function getJson(url, opts = {}) {
  const res = await http(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  const text = await res.text();
  if (!res.ok) throw new HttpError(res.status, `${res.status} from ${new URL(url).host}: ${text.slice(0, 160)}`);
  try { return JSON.parse(text); } catch { throw new HttpError(502, `Non-JSON reply from ${new URL(url).host}`); }
}

export async function download(url, headers = {}) {
  const res = await http(url, { headers, timeout: 180000 });
  if (!res.ok) throw new HttpError(res.status, `Download failed (${res.status})`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_FILE_BYTES) throw new Error(`File too large (${Math.round(len / 1048576)} MB)`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE_BYTES) throw new Error('File too large');
  return { buf, type: res.headers.get('content-type') || '', disposition: res.headers.get('content-disposition') || '' };
}

const decode = (s = '') =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();

function metaTag(html, key) {
  const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? decode(m[1]) : '';
}

async function openGraph(url) {
  const res = await http(url, { headers: { Accept: 'text/html' } });
  if (!res.ok) throw new HttpError(res.status, `${new URL(url).host} answered ${res.status}`);
  const html = await res.text();
  let title = metaTag(html, 'og:title') || metaTag(html, 'twitter:title') || decode((html.match(/<title>([^<]*)/i) || [])[1]);
  // a generic site title means we got a landing/blocked page rather than the model
  if (/^(thangs|cults|thingiverse|printables|makerworld)\b[^|]*\|/i.test(title) || /just a moment/i.test(title)) title = '';
  return {
    title: title.replace(/\s*[|–-]\s*(MakerWorld|Printables\.com|Thingiverse|Thangs|Cults).*$/i, ''),
    image: metaTag(html, 'og:image') || metaTag(html, 'twitter:image'),
    description: metaTag(html, 'og:description') || metaTag(html, 'description'),
    html,
  };
}

export const safeName = (s) =>
  (s || 'model').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'model';

// ---------------------------------------------------------------- detection
export function detect(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new HttpError(400, 'That does not look like a valid link'); }
  const host = u.hostname.replace(/^www\./, '');
  const p = u.pathname;
  let m;
  if (/makerworld\.com(\.cn)?$/.test(host) && (m = p.match(/\/models\/(\d+)/))) {
    const prof = (u.hash.match(/profileId-(\d+)/) || [])[1];
    return { source: 'makerworld', sourceId: m[1], profileId: prof, url: `https://makerworld.com/en/models/${m[1]}${prof ? `#profileId-${prof}` : ''}` };
  }
  if (/printables\.com$/.test(host) && (m = p.match(/\/model\/(\d+)/)))
    return { source: 'printables', sourceId: m[1], url: `https://www.printables.com/model/${m[1]}` };
  if (/thingiverse\.com$/.test(host) && (m = p.match(/thing:(\d+)/)))
    return { source: 'thingiverse', sourceId: m[1], url: `https://www.thingiverse.com/thing:${m[1]}` };
  if (/thangs\.com$/.test(host)) {
    m = p.match(/-(\d+)(?:\/|$)/) || p.match(/\/m\/(\d+)/);
    return { source: 'thangs', sourceId: m ? m[1] : p, url: u.origin + p };
  }
  if (/cults3d\.com$/.test(host) && /\/3d-model\//.test(p))
    return { source: 'cults3d', sourceId: p.split('/').filter(Boolean).pop(), url: u.origin + p };
  return { source: 'other', sourceId: u.origin + p, url: u.href };
}

// ---------------------------------------------------------------- MakerWorld
// Reverse-engineered, unofficial endpoints. api.bambulab.com mirrors makerworld.com/api/v1 without Cloudflare.
const MW_BASES = ['https://api.bambulab.com/v1', 'https://makerworld.com/api/v1'];

async function mw(pathAndQuery, { auth = true } = {}) {
  const token = settings.makerworldToken();
  const headers = { Referer: 'https://makerworld.com/', Origin: 'https://makerworld.com' };
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const errors = [];
  for (const base of MW_BASES) {
    try { return await getJson(base + pathAndQuery, { headers }); }
    catch (e) {
      errors.push(e);
      // a real API answer (not a Cloudflare/network problem) won't change on the mirror
      if ([400, 401, 403, 404, 405].includes(e.status) && base.includes('bambulab')) break;
    }
  }
  const e = errors[0];
  if (e?.status === 401) throw new HttpError(401, 'MakerWorld rejected the token — it may have expired. Paste a fresh one in Settings.');
  throw e;
}

let cachedUid = null;
let cachedFor = null;
// The numeric user id of the token owner (needed to list collections)
export async function mwMyUid() {
  if (process.env.MAKERWORLD_UID) return process.env.MAKERWORLD_UID;
  const token = settings.makerworldToken();
  if (cachedUid && cachedFor === token) return cachedUid;
  const p = await mw('/design-user-service/my/profile');
  const uid = findKey(p, ['uid', 'userId', 'user_id']);
  if (!uid) throw new HttpError(502, 'Could not read your user id from MakerWorld — set MAKERWORLD_UID in docker-compose');
  cachedUid = String(uid); cachedFor = token;
  return cachedUid;
}
function findKey(obj, keys, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return null;
  for (const k of keys) if (obj[k] != null && typeof obj[k] !== 'object') return obj[k];
  for (const v of Object.values(obj)) { const r = findKey(v, keys, depth + 1); if (r) return r; }
  return null;
}

// Find the first array of objects inside an unknown JSON shape (MakerWorld field names drift over time).
function findArray(obj, pred, depth = 0) {
  if (!obj || depth > 5) return null;
  if (Array.isArray(obj)) return obj.length && obj.every((x) => x && typeof x === 'object') && obj.some(pred) ? obj : null;
  if (typeof obj !== 'object') return null;
  for (const k of ['hits', 'list', 'items', 'designs', 'favorites', 'data', 'rows', 'records']) {
    const r = findArray(obj[k], pred, depth + 1);
    if (r) return r;
  }
  for (const v of Object.values(obj)) {
    const r = findArray(v, pred, depth + 1);
    if (r) return r;
  }
  return null;
}
const pickImg = (x) => (typeof x === 'string' ? x : x && (x.url || x.coverUrl || x.cover || x.src)) || '';

function mapDesign(d) {
  const id = d.id || d.designId;
  return {
    id: String(id),
    title: d.title || d.name || `Model ${id}`,
    cover: pickImg(d.cover) || d.coverUrl || pickImg((d.images || d.designPictures || [])[0]) || '',
    creator: d.designCreator?.name || d.creator?.name || d.creatorName || '',
    likes: d.likeCount ?? null,
    downloads: d.downloadCount ?? null,
    url: `https://makerworld.com/en/models/${id}`,
  };
}

export async function mwDesign(id) {
  const d = await mw(`/design-service/design/${id}`);
  return d.design || d;
}

// MakerWorld sometimes serialises nested objects as JSON strings
const obj = (v) => {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { try { return JSON.parse(v.replace(/'/g, '"').replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null')); } catch { return null; } }
};
const fil = (f) => ({ type: f.type || '', color: f.color || '', usedG: num(f.usedG ?? f.used_g), usedM: num(f.usedM ?? f.used_m) });
const num = (v) => (v == null || v === '' || isNaN(+v) ? null : +v);

// A print profile ("instance") with the stats MakerWorld shows on the model page
export function mapProfile(i, design) {
  const info = obj(i.extention)?.modelInfo || {};
  const compat = info.compatibility || {};
  const others = (info.otherCompatibility || []).map((c) => c.devProductName).filter(Boolean);
  return {
    instanceId: String(i.id),
    profileId: i.profileId != null ? String(i.profileId) : null,
    title: i.title || 'Print profile',
    isDefault: !!i.isDefault || String(design?.defaultInstanceId) === String(i.id),
    cover: i.cover || '',
    prediction: num(i.prediction),
    weight: num(i.weight),
    filaments: (obj(i.instanceFilaments) || []).map(fil),
    printer: compat.devProductName || null,
    otherPrinters: others,
    nozzle: num(compat.nozzleDiameter),
    needAms: !!i.needAms,
    plates: (info.plates || []).map((p) => ({
      index: p.index, name: p.name || '', prediction: num(p.prediction), weight: num(p.weight),
      thumbnail: p.thumbnail?.url || p.top_picture?.url || '', filaments: (p.filaments || []).map(fil),
    })),
    fileSize: num(info.f3mf?.size),
    downloads: num(i.downloadCount),
    prints: num(i.printCount),
    rating: i.ratingCount ? Math.round((i.ratingScoreTotal / i.ratingCount) * 10) / 10 : null,
    ratingCount: num(i.ratingCount),
    creator: obj(i.instanceCreator)?.name || '',
  };
}

export async function mwProfiles(designId) {
  const des = await mwDesign(designId);
  const profiles = (des.instances || []).map((i) => mapProfile(i, des));
  // default first, then most printed
  profiles.sort((a, b) => (b.isDefault - a.isDefault) || ((b.prints || 0) - (a.prints || 0)));
  return { design: des, profiles };
}

// Pick the profile a link points at (#profileId-…), else the default one
export function pickProfile(profiles, wanted) {
  return (wanted && profiles.find((p) => p.profileId === String(wanted) || p.instanceId === String(wanted)))
    || profiles.find((p) => p.isDefault) || profiles[0] || null;
}

export async function mwMyCollections() {
  if (!settings.makerworldToken() && !process.env.MAKERWORLD_UID) throw new HttpError(401, 'Add your MakerWorld token in Settings to see your collections');
  const uid = await mwMyUid();
  const all = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const r = await mw(`/design-service/favorites/v2/list/${uid}?offset=${offset}&limit=100`);
    const arr = findArray(r, (x) => x.id && (x.name || x.title)) || [];
    all.push(...arr);
    if (arr.length < 100 || (r.total != null && all.length >= r.total)) break;
  }
  return all.map((c) => ({
    id: String(c.id),
    name: c.title || c.name,
    count: c.designCnt ?? c.designCount ?? c.count ?? null,
    cover: pickImg(c.cover) || c.coverUrl || pickImg((c.designCover || c.covers || c.coverList || [])[0]) || '',
    isPublic: c.status != null ? c.status === 2 : null,
  }));
}

export async function mwCollectionInfo(id) {
  try {
    const r = await mw(`/design-service/favorites/${id}?handle=en`);
    const c = r.favorites || r.collection || r;
    return { id: String(id), name: c.name || c.title || `Collection ${id}`, count: c.designCount ?? c.designCnt ?? null };
  } catch {
    return { id: String(id), name: `Collection ${id}`, count: null };
  }
}

export async function mwCollectionDesigns(id, offset = 0, limit = 24) {
  const q = `?limit=${limit}&offset=${offset}`;
  let r;
  try { r = await mw(`/design-service/favorites/${id}/designs${q}`); }
  catch { r = await mw(`/design-service/favorites/designs/${id}${q}`); }
  const arr = findArray(r, (x) => (x.id || x.designId) && (x.title || x.name)) || [];
  return { total: r.total ?? r.totalCount ?? null, designs: arr.map(mapDesign) };
}

export function parseCollectionUrl(raw) {
  const m = String(raw).match(/collections\/(\d+)/) || String(raw).match(/^\s*(\d+)\s*$/);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------- Printables (public GraphQL)
const PRINTABLES_GQL = 'https://api.printables.com/graphql/';
async function printablesGql(query, variables) {
  const r = await getJson(PRINTABLES_GQL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://www.printables.com', Referer: 'https://www.printables.com/' },
    body: JSON.stringify({ query, variables }),
  });
  if (r.errors?.length && !r.data) throw new Error(r.errors[0].message);
  return r.data;
}

// ---------------------------------------------------------------- resolve metadata
export async function resolve(rawUrl) {
  const d = detect(rawUrl);
  const meta = { ...d, title: '', creator: '', image: '', description: '', warnings: [] };

  try {
    if (d.source === 'makerworld') {
      const { design: des, profiles } = await mwProfiles(d.sourceId);
      meta.profiles = profiles;
      meta.selectedProfile = pickProfile(profiles, d.profileId)?.instanceId || null;
      const m = mapDesign(des);
      Object.assign(meta, { title: m.title, creator: m.creator, image: m.cover, description: decode((des.summary || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').slice(0, 300) });
    } else if (d.source === 'printables') {
      const data = await printablesGql(
        'query P($id: ID!){ print(id:$id){ id name user{ publicUsername } image{ filePath } } }', { id: d.sourceId });
      const p = data?.print;
      if (p) Object.assign(meta, {
        title: p.name, creator: p.user?.publicUsername || '',
        image: p.image?.filePath ? `https://media.printables.com/${p.image.filePath}` : '',
      });
    } else if (d.source === 'thingiverse' && settings.thingiverseToken()) {
      const t = await getJson(`https://api.thingiverse.com/things/${d.sourceId}`, { headers: { Authorization: `Bearer ${settings.thingiverseToken()}` } });
      Object.assign(meta, { title: t.name, creator: t.creator?.name || '', image: t.default_image?.url || t.thumbnail || '' });
    }
  } catch (e) {
    meta.warnings.push(`API lookup failed: ${e.message}`);
  }

  if (!meta.title || !meta.image) {
    try {
      const og = await openGraph(d.url.split('#')[0]);
      meta.title ||= og.title;
      meta.image ||= og.image;
      meta.description ||= og.description;
    } catch (e) {
      meta.warnings.push(`Page lookup failed: ${e.message}`);
    }
  }
  if (!meta.title) {
    // Last resort: make a readable title from the URL slug
    const slug = new URL(d.url).pathname.split('/').filter(Boolean).pop() || '';
    meta.title = decodeURIComponent(slug).replace(/^thing:(\d+)$/, 'Thingiverse thing $1').replace(/^\d+-/, '').replace(/-\d+$/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || 'Untitled model';
    meta.titleGuessed = true;
  }
  return meta;
}

// ---------------------------------------------------------------- model files
// Returns [{ name, buf }]. Throws with a friendly message when the site needs a manual upload.
export async function fetchModelFiles(item) {
  const out = [];
  if (item.source === 'makerworld') {
    if (!settings.makerworldToken()) throw new Error('MakerWorld needs your token (Settings) to download files — or upload the file manually');
    const { design: des, profiles } = await mwProfiles(item.sourceId);
    const chosen = pickProfile(profiles, item.profile?.instanceId || item.profileId);
    if (!chosen) throw new Error('This MakerWorld model has no print profile to download');
    chosen.id = chosen.instanceId;
    const r = await mw(`/design-service/instance/${chosen.id}/f3mf?type=download`);
    const url = r.url || r.data?.url || r.downloadUrl || findUrl(r);
    if (!url) throw new Error('MakerWorld did not return a download link (daily download limit or expired token?)');
    const { buf } = await download(url);
    out.push({ name: safeName(`${des.title || item.title} - ${chosen.title || 'profile'}`).replace(/(\.3mf)?$/i, '.3mf'), buf, instanceId: chosen.instanceId });
  } else if (item.source === 'printables') {
    const data = await printablesGql(
      'query F($id: ID!){ print(id:$id){ id stls{ id name fileSize } } }', { id: item.sourceId });
    const stls = (data?.print?.stls || []).slice(0, 25);
    if (!stls.length) throw new Error('No STL files found on Printables — upload a file manually');
    let lastErr = '';
    for (const f of stls) {
      const link = await printablesGql(
        `mutation D($id: ID!, $modelId: ID!, $fileType: DownloadFileTypeEnum!, $source: DownloadSourceEnum!){
           getDownloadLink(id:$id, printId:$modelId, fileType:$fileType, source:$source){ ok errors{ field messages } output{ link } } }`,
        { id: f.id, modelId: item.sourceId, fileType: 'stl', source: 'model_detail' });
      const href = link?.getDownloadLink?.output?.link;
      if (!href) {
        lastErr = (link?.getDownloadLink?.errors || []).flatMap((e) => e.messages || []).join(' ') || 'no link returned';
        continue;
      }
      const { buf } = await download(href);
      out.push({ name: safeName(f.name), buf });
    }
    if (!out.length) throw new Error(`Printables refused the download (${lastErr}) — try again later or upload the file manually`);
  } else if (item.source === 'thingiverse') {
    const tok = settings.thingiverseToken();
    if (!tok) throw new Error('Thingiverse needs an API token (Settings) for automatic downloads — or upload the file manually');
    const files = await getJson(`https://api.thingiverse.com/things/${item.sourceId}/files`, { headers: { Authorization: `Bearer ${tok}` } });
    const models = files.filter((f) => /\.(stl|3mf|obj)$/i.test(f.name)).slice(0, 25);
    if (!models.length) throw new Error('No STL/3MF/OBJ files on this Thing');
    for (const f of models) {
      const { buf } = await download(f.download_url || f.public_url, { Authorization: `Bearer ${tok}` });
      out.push({ name: safeName(f.name), buf });
    }
  } else {
    throw new Error(`${SOURCES[item.source]?.name || 'This site'} has no public download API — upload the file manually`);
  }
  return out;
}

function findUrl(obj, depth = 0) {
  if (!obj || depth > 4) return null;
  if (typeof obj === 'string') return /^https?:\/\//.test(obj) ? obj : null;
  if (typeof obj !== 'object') return null;
  for (const v of Object.values(obj)) { const r = findUrl(v, depth + 1); if (r) return r; }
  return null;
}
