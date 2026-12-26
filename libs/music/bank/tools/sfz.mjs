// A small SFZ reader: preprocessor (#include, #define), header inheritance and region selection.
import { posix } from "node:path";

const NOTE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

export function keyNumber(v) {
    if (/^-?\d+$/.test(v)) return +v;
    const m = /^([a-g])([#b]?)(-?\d)$/i.exec(v);
    if (!m) throw new Error(`not a key: ${v}`);
    return NOTE[m[1].toLowerCase()] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (+m[3] + 1) * 12;
}

/** Expands #include and #define in file order. `load(path)` returns the text of a file inside the set. */
export async function preprocess(entry, load) {
    const defines = new Map();
    const root = posix.dirname(entry);
    let out = "";
    const substitute = (text) => {
        for (const name of [...defines.keys()].sort((a, b) => b.length - a.length)) text = text.replaceAll(name, defines.get(name));
        return text;
    };
    async function file(path, depth) {
        if (depth > 16) throw new Error("include depth");
        const text = (await load(path)).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
        for (const line of text.split(/\r?\n/)) {
            const directive = /#include\s+"([^"]+)"|#define\s+(\$\w+)\s+(\S+)/g;
            let last = 0;
            for (let m; (m = directive.exec(line)); ) {
                out += substitute(line.slice(last, m.index)) + " ";
                last = directive.lastIndex;
                if (m[1]) await file(posix.join(root, substitute(m[1]).replaceAll("\\", "/")), depth + 1);
                else defines.set(m[2], substitute(m[3]));
            }
            out += substitute(line.slice(last)) + "\n";
        }
    }
    await file(entry, 0);
    return out;
}

/** Returns every region with the opcodes of its global, master and group headers merged in. */
export function parse(text) {
    const control = {}, curves = [];
    let global = {}, master = {}, group = {}, current = null;
    const regions = [];
    const token = /<(\w+)>|([\w$]+)=((?:(?!\s+[\w$]+=|\s*<).)*)/g;
    for (let m; (m = token.exec(text)); ) {
        if (m[1]) {
            const h = m[1];
            if (h === "control") current = control;
            else if (h === "global") { global = current = {}; master = {}; group = {}; }
            else if (h === "master") { master = current = {}; group = {}; }
            else if (h === "group") group = current = {};
            else if (h === "region") regions.push({ scopes: [global, master, group], own: (current = {}) });
            else if (h === "curve") curves.push((current = {}));
            else current = {};
        } else if (current) current[m[2]] = m[3].trim();
    }
    return { control, regions: regions.map((r) => Object.assign({}, ...r.scopes, r.own)) };
}

/** The default value of every controller the set declares, 0..1. */
export function ccDefaults(control) {
    const cc = new Map();
    for (const [k, v] of Object.entries(control)) {
        let m;
        if ((m = /^set_cc(\d+)$/.exec(k))) cc.set(+m[1], +v / 127);
        else if ((m = /^set_hdcc(\d+)$/.exec(k))) cc.set(+m[1], +v);
    }
    return cc;
}

const CURVES = { 1: (x) => 2 * x - 1, 2: (x) => 1 - x, 4: (x) => x * x };

/** An opcode's value with its `_oncc` / `_cc` modulation applied at the set's default controller positions. */
export function value(region, name, cc, fallback) {
    let result = region[name] === undefined ? undefined : +region[name];
    const pattern = new RegExp(`^${name}(?:_oncc|_cc)(\\d+)$`);
    let multiplier;
    for (const [k, v] of Object.entries(region)) {
        const m = pattern.exec(k);
        if (!m) continue;
        const curve = region[`${name}_curvecc${m[1]}`];
        const x = cc.get(+m[1]) ?? 0;
        const amount = +v * (CURVES[curve] ?? ((y) => y))(x);
        if (name === "amplitude") multiplier = (multiplier ?? 1) * (amount / 100);
        else result = (result ?? fallback) + amount;
    }
    if (name === "amplitude") return (result ?? fallback) * (multiplier ?? 1);
    return result ?? fallback;
}

/** Keeps the regions that sound on a plain note-on with the controllers at their defaults. First round robin only. */
export function playable(regions, control) {
    const cc = ccDefaults(control);
    return regions.filter((r) => {
        if (!r.sample) return false;
        if (r.trigger && r.trigger !== "attack") return false;
        if (r.sw_last !== undefined && keyNumber(r.sw_last) !== keyNumber(r.sw_default ?? r.sw_last)) return false;
        if (+(r.seq_position ?? 1) !== 1 || +(r.lorand ?? 0) !== 0) return false;
        for (const [k, v] of Object.entries(r)) {
            let m;
            if (/^on_(lo|hi)cc/.test(k)) return false;
            if ((m = /^locc(\d+)$/.exec(k)) && (cc.get(+m[1]) ?? 0) * 127 < +v - 0.5) return false;
            if ((m = /^hicc(\d+)$/.exec(k)) && (cc.get(+m[1]) ?? 0) * 127 > +v + 0.5) return false;
        }
        return true;
    });
}

export function ranges(r) {
    const key = r.key === undefined ? undefined : keyNumber(r.key);
    return {
        lokey: r.lokey !== undefined ? keyNumber(r.lokey) : key ?? 0,
        hikey: r.hikey !== undefined ? keyNumber(r.hikey) : key ?? 127,
        root: r.pitch_keycenter !== undefined ? keyNumber(r.pitch_keycenter) : key ?? 60,
        lovel: Math.max(1, +(r.lovel ?? 1)),
        hivel: +(r.hivel ?? 127),
    };
}

/** Thins velocity layers and root keys and closes the gaps that leaves. `keys` limits the played keys (drum kits). */
export function select(regions, { layers = Infinity, keyStep = 1, keys } = {}) {
    let zones = regions.map((r) => ({ r, ...ranges(r) })).filter((z) => !keys || keys.includes(z.lokey));
    if (keyStep > 1) {
        const roots = [...new Set(zones.map((z) => z.root))].sort((a, b) => a - b);
        const kept = roots.filter((_, i) => i % keyStep === 0 || i === roots.length - 1);
        const low = Math.min(...zones.map((z) => z.lokey)), high = Math.max(...zones.map((z) => z.hikey));
        zones = zones.filter((z) => kept.includes(z.root));
        for (const z of zones) {
            const i = kept.indexOf(z.root);
            z.lokey = i === 0 ? low : Math.floor((kept[i - 1] + z.root) / 2) + 1;
            z.hikey = i === kept.length - 1 ? high : Math.floor((z.root + kept[i + 1]) / 2);
        }
    }
    const groups = Map.groupBy(zones, (z) => `${z.lokey}-${z.hikey}`);
    const result = [];
    for (const g of groups.values()) {
        g.sort((a, b) => a.lovel - b.lovel);
        const n = Math.min(layers, g.length);
        const kept = Array.from({ length: n }, (_, i) => g[Math.round(((i + 1) * g.length) / n) - 1]);
        const bounds = kept.slice(0, -1).map((z, i) => Math.floor((z.hivel + kept[i + 1].lovel) / 2));
        kept.forEach((z, i) => result.push({ ...z, lovel: i === 0 ? 1 : bounds[i - 1] + 1, hivel: i === n - 1 ? 127 : bounds[i] }));
    }
    return result;
}

/** The linear gain the SFZ velocity response gives a region at a velocity (amp_veltrack and amp_velcurve_N). */
export function velocityGain(region, cc, velocity) {
    const track = value(region, "amp_veltrack", cc, 100) / 100;
    const points = Object.entries(region)
        .map(([k, v]) => [/^amp_velcurve_(\d+)$/.exec(k)?.[1], +v])
        .filter(([k]) => k !== undefined)
        .map(([k, v]) => [+k, v]);
    let curve = (velocity / 127) ** 2;
    if (points.length) {
        points.push(...[[0, 0], [127, 1]].filter(([x]) => !points.some((p) => p[0] === x)));
        points.sort((a, b) => a[0] - b[0]);
        const i = points.findIndex((p) => p[0] >= velocity);
        const [x0, y0] = points[Math.max(0, i - 1)], [x1, y1] = points[i];
        curve = x1 === x0 ? y1 : y0 + ((y1 - y0) * (velocity - x0)) / (x1 - x0);
    }
    return track >= 0 ? 1 - track + track * curve : 1 + track * curve;
}
