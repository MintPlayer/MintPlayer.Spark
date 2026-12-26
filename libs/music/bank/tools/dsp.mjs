// Measuring and cutting samples: where one starts, its pitch, its level, a loop for a held note.

export const peakOf = (x) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);

/** Cuts the silence before a recording starts, keeping 2 ms, so that a note sounds when it is played. */
export function trimStart(x, rate, share = 0.01) {
    const threshold = peakOf(x) * share;
    let at = 0;
    while (at < x.length && Math.abs(x[at]) < threshold) at++;
    const out = x.slice(Math.max(0, at - Math.round(0.002 * rate)));
    // Cut into a slow attack, a sample would start with a click.
    const fade = Math.min(out.length, Math.round(0.005 * rate));
    for (let i = 0; i < fade; i++) out[i] *= i / fade;
    return out;
}

/** The sound at a gain, with what would pass full scale bent below it. */
export function softClip(x, gain) {
    const knee = 0.75;
    return Float32Array.from(x, (v) => {
        const y = v * gain;
        const a = Math.abs(y);
        return a <= knee ? y : Math.sign(y) * (knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee)));
    });
}

export function rmsOf(x, from, to) {
    let sum = 0;
    const end = Math.min(x.length, to);
    for (let i = from; i < end; i++) sum += x[i] * x[i];
    return Math.sqrt(sum / Math.max(1, end - from));
}

/** At most `seconds`, the last quarter faded out. */
export function cut(x, rate, seconds) {
    const n = Math.round(seconds * rate);
    if (x.length <= n) {
        const fade = Math.min(x.length, Math.round(0.02 * rate));
        return Float32Array.from(x, (v, i) => (i < x.length - fade ? v : (v * (x.length - i)) / fade));
    }
    const fade = Math.round(n * 0.25);
    return Float32Array.from(x.subarray(0, n), (v, i) => (i < n - fade ? v : v * Math.cos((((i - (n - fade)) / fade) * Math.PI) / 2) ** 2));
}

/** Finds a loop late in a held note, ending within `seconds`, and crossfades its end into what comes before its start. */
export function makeLoop(x, rate, seconds) {
    const length = Math.min(x.length, Math.round(seconds * rate));
    const window = 2048;
    const measure = 8192;
    const squares = new Float64Array(x.length + 1);
    for (let i = 0; i < x.length; i++) squares[i + 1] = squares[i] + x[i] ** 2;
    const rms = (at) => Math.sqrt(Math.max(0, squares[at] - squares[at - measure]) / measure) + 1e-9;
    const shortest = Math.round(Math.min(1.2 * rate, length * 0.3));
    let best = { score: Infinity };
    for (let end = Math.round(length * 0.82); end <= length - 64; end += 1201) {
        for (let start = Math.max(measure, Math.round(length * 0.22)); start < end - shortest; start += 23) {
            let diff = 0;
            let energy = 1e-12;
            for (let i = -window; i < window; i += 8) {
                const a = x[start + i];
                const b = x[end + i] ?? 0;
                diff += (a - b) ** 2;
                energy += a * a + b * b;
            }
            const score = diff / energy + 0.5 * Math.abs(Math.log(rms(start) / rms(end)));
            if (score < best.score) best = { score, start, end };
        }
    }
    const { start, end } = best;
    if (start === undefined) return undefined;
    const fade = Math.min(Math.round(0.3 * rate), start, Math.round((end - start) * 0.5));
    const out = x.slice(0, end + 64);
    for (let i = 0; i < fade; i++) {
        const t = ((i + 1) / fade) * (Math.PI / 2);
        out[end - fade + i] = x[end - fade + i] * Math.cos(t) + x[start - fade + i] * Math.sin(t);
    }
    for (let i = 0; i < 64; i++) out[end + i] = x[start + i];
    return { data: out, start, end };
}

export const hzOf = (key) => 440 * 2 ** ((key - 69) / 12);

/**
 * The pitch near `expected`, by McLeod's normalised difference: cents off, and how sure (0..1).
 * `reach` is how many semitones to either side are searched.
 */
export function pitchOf(x, rate, expected, from = 0.25, reach = 2.5) {
    const size = 8192;
    const start = Math.max(0, Math.min(Math.round(from * rate), x.length - size * 2));
    const longest = Math.ceil((rate / expected) * 2 ** (reach / 12)) + 2;
    const shortest = Math.max(2, Math.floor((rate / expected) * 2 ** (-reach / 12)) - 2);
    const at = (lag) => {
        let cross = 0;
        let energy = 1e-12;
        for (let i = start; i < start + size; i++) {
            const a = x[i] ?? 0;
            const b = x[i + lag] ?? 0;
            cross += a * b;
            energy += a * a + b * b;
        }
        return (2 * cross) / energy;
    };
    const values = [];
    for (let lag = shortest; lag <= longest; lag++) values.push(at(lag));
    let best = -1;
    for (let i = 1; i < values.length - 1; i++) {
        if (values[i] > values[i - 1] && values[i] >= values[i + 1] && (best < 0 || values[i] > values[best])) best = i;
    }
    if (best < 0) return { cents: 0, clarity: 0 };
    const [a, b, c] = [values[best - 1], values[best], values[best + 1]];
    const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
    const hz = rate / (shortest + best + shift);
    return { cents: 1200 * Math.log2(hz / expected), clarity: b };
}

/** The pitch near `expected` from the spectrum: the strongest partial within a semitone and a half, in cents off. */
export function partialOf(x, rate, expected) {
    const size = Math.min(8192, x.length);
    let best = { cents: 0, magnitude: 0 };
    for (let cents = -150; cents <= 150; cents += 3) {
        const step = (2 * Math.PI * expected * 2 ** (cents / 1200)) / rate;
        let re = 0;
        let im = 0;
        for (let i = 0; i < size; i++) {
            const v = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
            re += v * Math.cos(step * i);
            im += v * Math.sin(step * i);
        }
        const magnitude = Math.hypot(re, im);
        if (magnitude > best.magnitude) best = { cents, magnitude };
    }
    // At the edge of the search it is no peak.
    return { cents: best.cents, clarity: Math.abs(best.cents) < 147 ? 1 : 0 };
}

/** The two filters of ITU-R BS.1770, which weigh sound as ears do, for any sample rate. */
export function kWeighted(x, rate) {
    const biquad = (input, [b0, b1, b2, a1, a2]) => {
        const out = new Float32Array(input.length);
        let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (let i = 0; i < input.length; i++) {
            const v = b0 * input[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = input[i]; y2 = y1; y1 = v;
            out[i] = v;
        }
        return out;
    };
    const shelf = () => {
        const f0 = 1681.974450955533, gain = 3.999843853973347, q = 0.7071752369554196;
        const k = Math.tan((Math.PI * f0) / rate), vh = 10 ** (gain / 20), vb = vh ** 0.4996667741545416;
        const a0 = 1 + k / q + k * k;
        return [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
    };
    const highPass = () => {
        const f0 = 38.13547087602444, q = 0.5003270373238773;
        const k = Math.tan((Math.PI * f0) / rate);
        const a0 = 1 + k / q + k * k;
        return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
    };
    return biquad(biquad(x, shelf()), highPass());
}

/** The loudest 400 ms of a stereo sound, in LUFS. */
export function loudness(left, right, rate) {
    const l = kWeighted(left, rate);
    const r = kWeighted(right, rate);
    const window = Math.min(l.length, Math.round(0.4 * rate));
    const step = Math.round(0.05 * rate);
    let best = 1e-12;
    for (let at = 0; at + window <= l.length; at += step) {
        let sum = 0;
        for (let i = at; i < at + window; i++) sum += l[i] * l[i] + r[i] * r[i];
        best = Math.max(best, sum / window);
    }
    return -0.691 + 10 * Math.log10(best);
}
