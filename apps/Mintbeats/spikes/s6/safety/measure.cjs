'use strict';
// node measure.cjs
// Hostile files, each in a fresh worker with a 256 MB heap cap that is terminated after 5 s.
// "ms" is the parse alone. Memory is the process's peak growth: ArrayBuffers are outside the heap cap.
const path = require('path');
const zlib = require('zlib');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

if (!isMainThread) {
  const readers = {
    own: () => require('../musicxml/own-reader.cjs').read,
    'musicxml-io': () => require('musicxml-io').parseAuto,
    stringsync: () => { const { MusicXML } = require('@stringsync/musicxml'); return (b) => MusicXML.parse(Buffer.from(b).toString()); },
    midi: () => require('../midi/midi.cjs').read,
    abcjs: () => { const r = require('../abc/abcjs-reader.cjs'); return (b) => r.readNotes(Buffer.from(b).toString()); },
  };
  const read = readers[workerData.reader]();
  parentPort.postMessage({ ready: true });
  const t0 = performance.now();
  let outcome;
  try { read(workerData.bytes); outcome = 'parsed'; }
  catch (e) { outcome = 'refused: ' + String(e && e.message !== undefined ? e.message : e).split('\n')[0].slice(0, 45); }
  parentPort.postMessage({ outcome, ms: Math.round(performance.now() - t0) });
  return;
}

function run(reader, bytes) {
  return new Promise((resolve) => {
    const before = process.memoryUsage.rss();
    let peak = before, timer, done = false;
    const sample = setInterval(() => (peak = Math.max(peak, process.memoryUsage.rss())), 5);
    const worker = new Worker(__filename, { workerData: { reader, bytes }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(sample);
      peak = Math.max(peak, process.memoryUsage.rss());
      worker.terminate().then(() => resolve({ ...result, mb: Math.round((peak - before) / 1048576) }));
    };
    worker.on('message', (m) => (m.ready ? (timer = setTimeout(() => finish({ outcome: 'TERMINATED after 5 s', ms: 5000 }), 5000)) : finish(m)));
    worker.on('error', (e) => finish({ outcome: 'WORKER DIED: ' + e.code, ms: -1 }));
  });
}

const enc = (s) => new TextEncoder().encode(s);
const score = (body, doctype = '') => `<?xml version="1.0"?>${doctype}<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list><part id="P1">${body}</part></score-partwise>`;
const note = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>';
const good = score(`<measure number="1"><attributes><divisions>1</divisions></attributes>${note.repeat(4)}</measure>`);

/** A minimal zip with one deflated entry per file; `claim` overrides the size written in the headers. */
function zip(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const { name, data, claim } of entries) {
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const n = Buffer.from(name), local = Buffer.alloc(30), dir = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(claim ?? data.length, 22); local.writeUInt16LE(n.length, 26);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(claim ?? data.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(local, n, packed);
    central.push(dir, n);
    offset += 30 + n.length + packed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
const container = { name: 'META-INF/container.xml', data: Buffer.from('<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>') };

function xmlCases() {
  const laughs = '<!DOCTYPE score-partwise [<!ENTITY a "ha">' + [...'bcdefghij'].map((c, i) => `<!ENTITY ${c} "${`&${'abcdefghij'[i]};`.repeat(10)}">`).join('') + ']>';
  const zeros = Buffer.alloc(300 * 1024 * 1024, 0x20);
  return {
    'sound file (control)': enc(good),
    'truncated': enc(good.slice(0, good.length >> 1)),
    'oversized, 30 MB': enc(score(`<measure number="1">${note.repeat(330000)}</measure>`)),
    '2 MB of empty notes (at the tag limit)': enc(score(`<measure number="1">${'<note/>'.repeat(299900)}</measure>`)),
    '7.9 MB of notes (under both limits?)': enc(score(`<measure number="1">${note.repeat(55000)}</measure>`)),
    'nested 100,000 deep': enc(score('<a>'.repeat(100000) + '</a>'.repeat(100000))),
    'billion laughs': enc(score('<measure number="1"><words>&j;</words></measure>', laughs)),
    'one big entity, many uses': enc(score('<measure number="1">' + '<words>&a;</words>'.repeat(5000) + '</measure>', `<!DOCTYPE s [<!ENTITY a "${'x'.repeat(9000)}">]>`)),
    'external entity (XXE)': enc(score('<measure number="1"><words>&x;</words></measure>', '<!DOCTYPE s [<!ENTITY x SYSTEM "file:///etc/passwd">]>')),
    'unclosed comment': enc(good.replace('<part id="P1">', '<part id="P1"><!--')),
    'mxl (control)': zip([container, { name: 'score.xml', data: Buffer.from(good) }]),
    'mxl bomb, 300 MB unpacked': zip([container, { name: 'score.xml', data: zeros }]),
    'mxl bomb with lying size': zip([container, { name: 'score.xml', data: zeros, claim: 1000 }]),
    'mxl, 20,000 entries': zip([container, ...Array.from({ length: 20000 }, (_, i) => ({ name: `f${i}.xml`, data: Buffer.from('x') })), { name: 'score.xml', data: Buffer.from(good) }]),
    'mxl cut in half': zip([container, { name: 'score.xml', data: Buffer.from(good) }]).slice(0, 120),
  };
}

function midiCases() {
  const chunk = (id, data, claim) => { const h = Buffer.alloc(8); h.write(id); h.writeUInt32BE(claim ?? data.length, 4); return Buffer.concat([h, data]); };
  const header = (tracks, division = 480) => { const d = Buffer.alloc(6); d.writeUInt16BE(1, 0); d.writeUInt16BE(tracks, 2); d.writeUInt16BE(division, 4); return chunk('MThd', d); };
  const end = Buffer.from([0, 0xff, 0x2f, 0]);
  const notes = Buffer.from([0, 0x90, 60, 90, 0x83, 0x60, 60, 0]);              // running status, velocity 0 = off
  const file = (body, tracks = 1) => new Uint8Array(Buffer.concat([header(tracks), chunk('MTrk', body)]));
  const sound = file(Buffer.concat([notes, end]));
  return {
    'sound file (control)': sound,
    'truncated': sound.slice(0, sound.length - 6),
    'not a MIDI file': enc('MThdnonsense'),
    'declares 65,535 tracks': file(end, 65535),
    'chunk length 4 GB': new Uint8Array(Buffer.concat([header(1), chunk('MTrk', end, 0xffffffff)])),
    'endless variable-length number': file(Buffer.alloc(100000, 0xff)),
    'running status with no status': file(Buffer.concat([Buffer.from([0, 60, 90]), end])),
    'SMPTE division': new Uint8Array(Buffer.concat([header(1, 0xe728), chunk('MTrk', end)])),
    '1 MB text event': file(Buffer.concat([Buffer.from([0, 0xff, 1, 0xc0, 0x84, 0x3d]), Buffer.alloc(1052733, 65), end])),
    '1 MB of notes (under the limit)': file(Buffer.concat([Buffer.from([0, 0x90, 60, 90]), Buffer.from([0, 61, 90]).reduce((b) => b, Buffer.alloc(0)), Buffer.alloc(1048000, Buffer.from([0, 60, 90])), end])),
    'oversized, 1.1 MB': file(Buffer.concat([Buffer.alloc(1100000, 0), end])),
  };
}

function abcCases() {
  const head = 'X:1\nL:1/8\nK:C\n';
  return {
    'sound tune (control)': enc(head + 'CDEF|'),
    'truncated chord and string': enc(head + '[CEG "Am'),
    '2 MB on one line': enc(head + 'CDEF|'.repeat(400000)),
    '32 KB (at the limit)': enc(head + 'CDEF GABc|\n'.repeat(2900)),
    '32 KB of open slurs': enc(head + '('.repeat(32000) + 'C'),
    'rest of a billion bars': enc(head + 'Z1000000000|C'),
    'huge length and tuplet': enc(head + 'C99999999999 (9:9:999999999CDE/////////////////////////////////////////C'),
    '100,000 open brackets': enc(head + '['.repeat(100000)),
    '100,000 open slurs': enc(head + '('.repeat(100000) + 'C'),
    '10,000 repeats': enc(head + '|:C:|'.repeat(10000)),
    'macro that grows': enc('X:1\nm:~n=nnnnnnnnnn\nL:1/8\nK:C\n' + '~C'.repeat(20000)),
  };
}

/** Random damage to a sound file, same every run. */
function mutations(bytes, count) {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  return Array.from({ length: count }, () => {
    const copy = bytes.slice();
    for (let i = 1 + random(8); i > 0; i--) copy[random(copy.length)] = random(256);
    return copy;
  });
}

(async () => {
  const table = [
    ['own', xmlCases()], ['musicxml-io', xmlCases()], ['stringsync', Object.fromEntries(Object.entries(xmlCases()).filter(([k]) => !k.startsWith('mxl')))],
    ['midi', midiCases()], ['abcjs', abcCases()],
  ];
  const only = process.argv[2];
  for (const [reader, cases] of table) {
    if (only && reader !== only) continue;
    for (const [name, bytes] of Object.entries(cases)) {
      const r = await run(reader, bytes);
      console.log(`${reader.padEnd(12)}${name.padEnd(36)}${String(r.ms).padStart(6)} ms ${String(r.mb).padStart(5)} MB  ${r.outcome}`);
    }
  }
  // 300 damaged copies of each control file: in-process, only the slowest and any odd exception matter.
  const fuzz = { own: enc(good), midi: midiCases()['sound file (control)'], abcjs: enc('X:1\nM:6/8\nL:1/8\nK:Gm\n|:(3ABc [CE]2>D|1 "Gm"^F-F z:|2 G6|]\n') };
  const fns = {
    own: require('../musicxml/own-reader.cjs').read,
    midi: require('../midi/midi.cjs').read,
    abcjs: (b) => require('../abc/abcjs-reader.cjs').readNotes(Buffer.from(b).toString()),
  };
  for (const [name, bytes] of Object.entries(fuzz)) {
    if (only && name !== only) continue;
    let refused = 0, slowest = 0;
    for (const damaged of mutations(bytes, 300)) {
      const t0 = performance.now();
      try { fns[name](damaged); } catch { refused++; }
      slowest = Math.max(slowest, performance.now() - t0);
    }
    console.log(`fuzz ${name}: 300 damaged files, ${refused} refused, ${300 - refused} read, slowest ${Math.round(slowest)} ms`);
  }
})();
