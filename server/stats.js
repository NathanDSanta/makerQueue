// Reads print statistics out of model files: sliced data from Bambu/Orca 3MF projects, geometry from STL.
import { unzipSync, strFromU8 } from 'fflate';

const attrs = (s) => {
  const o = {};
  for (const m of s.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) o[m[1]] = m[2];
  return o;
};
const num = (v) => (v == null || v === '' || isNaN(+v) ? null : +v);

export function fileStats(name, buf) {
  try {
    if (/\.3mf$/i.test(name)) return stats3mf(buf);
    if (/\.stl$/i.test(name)) return statsStl(buf);
  } catch (e) {
    console.warn(`[stats] ${name}: ${e.message}`);
  }
  return null;
}

function stats3mf(buf) {
  const zip = unzipSync(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), {
    filter: (f) => /^Metadata\/(slice_info\.config|project_settings\.config|model_settings\.config)$/i.test(f.name),
  });
  const get = (n) => { const k = Object.keys(zip).find((x) => x.toLowerCase() === n.toLowerCase()); return k ? strFromU8(zip[k]) : ''; };
  const out = { kind: '3mf', plates: [] };

  // Settings the project was made with
  const ps = get('Metadata/project_settings.config');
  if (ps) {
    try {
      const j = JSON.parse(ps);
      const first = (v) => (Array.isArray(v) ? v[0] : v);
      out.printer = first(j.printer_model) || first(j.printer_settings_id) || null;
      out.nozzle = num(first(j.nozzle_diameter));
      out.layerHeight = num(first(j.layer_height));
      out.infill = first(j.sparse_infill_density) || null;
      out.walls = num(first(j.wall_loops));
      out.supports = j.enable_support != null ? first(j.enable_support) === '1' || first(j.enable_support) === true : null;
      out.process = first(j.print_settings_id) || null;
    } catch {}
  }

  // Sliced results (present when the 3MF was exported after slicing, as MakerWorld profiles are)
  const si = get('Metadata/slice_info.config');
  if (si) {
    for (const pm of si.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
      const meta = {};
      for (const m of pm[1].matchAll(/<metadata\b([^>]*)\/?>/g)) { const a = attrs(m[1]); meta[a.key] = a.value; }
      const filaments = [...pm[1].matchAll(/<filament\b([^>]*)\/?>/g)].map((m) => {
        const a = attrs(m[1]);
        return { type: a.type, color: a.color, usedG: num(a.used_g), usedM: num(a.used_m) };
      });
      out.plates.push({
        index: num(meta.index), prediction: num(meta.prediction), weight: num(meta.weight),
        printer: meta.printer_model_id || null, nozzle: num(meta.nozzle_diameters), filaments,
      });
    }
  }
  // plate names from model_settings
  const ms = get('Metadata/model_settings.config');
  if (ms && out.plates.length) {
    for (const pm of ms.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
      const meta = {};
      for (const m of pm[1].matchAll(/<metadata\b([^>]*)\/?>/g)) { const a = attrs(m[1]); meta[a.key] = a.value; }
      const p = out.plates.find((x) => x.index === num(meta.plater_id));
      if (p && meta.plater_name) p.name = meta.plater_name;
    }
  }
  if (out.plates.length) {
    out.prediction = out.plates.reduce((s, p) => s + (p.prediction || 0), 0) || null;
    out.weight = Math.round(out.plates.reduce((s, p) => s + (p.weight || 0), 0)) || null;
    out.filaments = mergeFilaments(out.plates.flatMap((p) => p.filaments));
  }
  return out;
}

function mergeFilaments(list) {
  const map = new Map();
  for (const f of list) {
    const k = `${f.type}|${(f.color || '').toUpperCase()}`;
    const cur = map.get(k) || { type: f.type, color: f.color, usedG: 0, usedM: 0 };
    cur.usedG += f.usedG || 0;
    cur.usedM += f.usedM || 0;
    map.set(k, cur);
  }
  return [...map.values()].map((f) => ({ ...f, usedG: Math.round(f.usedG * 10) / 10, usedM: Math.round(f.usedM * 100) / 100 }));
}

function statsStl(buf) {
  const isBinary = buf.length >= 84 && 84 + buf.readUInt32LE(80) * 50 === buf.length;
  let tris = 0, vol = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const add = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
    tris++;
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    for (const [x, y, z] of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]) {
      if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
    }
  };
  if (isBinary) {
    const n = buf.readUInt32LE(80);
    for (let i = 0, o = 84; i < n; i++, o += 50) {
      const f = (k) => buf.readFloatLE(o + 12 + k * 4);
      add(f(0), f(1), f(2), f(3), f(4), f(5), f(6), f(7), f(8));
    }
  } else {
    const v = [...buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => [+m[1], +m[2], +m[3]]);
    for (let i = 0; i + 2 < v.length; i += 3) add(...v[i], ...v[i + 1], ...v[i + 2]);
  }
  if (!tris) return null;
  const volumeCm3 = Math.abs(vol) / 1000;
  return {
    kind: 'stl',
    triangles: tris,
    size: max.map((m, i) => Math.round((m - min[i]) * 10) / 10),
    volumeCm3: Math.round(volumeCm3 * 10) / 10,
    solidPlaG: Math.round(volumeCm3 * 1.24), // upper bound: 100% solid PLA
  };
}
