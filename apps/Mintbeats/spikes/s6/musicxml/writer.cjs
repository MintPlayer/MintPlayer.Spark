'use strict';
// The spike's score model -> MusicXML 4.0. Writes what own-reader.cjs keeps, nothing more.
const { parse } = require('../lib/music.cjs');

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tag = (name, body, attrs = '') => (body === undefined ? '' : `<${name}${attrs}>${body}</${name}>`);

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Divisions per quarter that make every time in the score a whole number. */
function divisionsOf(score) {
  let lcm = 1;
  const need = (s) => {
    const f = parse(s);
    const d = f.d / gcd(f.d, 4);
    lcm = (lcm / gcd(lcm, d)) * d;
  };
  for (const part of score.parts) for (const m of part.measures) {
    for (const e of m.events) { need(e.onset); need(e.dur); }
    for (const a of m.attributes) need(a.at);
    for (const t of m.tempos) need(t.at);
  }
  return lcm;
}

function write(score) {
  const divisions = divisionsOf(score);
  const units = (s) => { const f = parse(s); return (f.n * divisions * 4) / f.d; };
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<score-partwise version="4.0">'];
  if (score.title) out.push(tag('work', tag('work-title', escape(score.title))));
  if (score.creators.length || score.rights.length) {
    out.push(tag('identification', score.creators.map((c) => tag('creator', escape(c.name), c.type ? ` type="${escape(c.type)}"` : '')).join('')
      + score.rights.map((r) => tag('rights', escape(r))).join('')));
  }
  out.push('<part-list>');
  score.parts.forEach((p, i) => {
    const midi = p.program === undefined && p.channel === undefined ? ''
      : `<midi-instrument id="P${i + 1}-I1">${tag('midi-channel', p.channel)}${tag('midi-program', p.program)}</midi-instrument>`;
    out.push(`<score-part id="P${i + 1}">${tag('part-name', escape(p.name))}${midi}</score-part>`);
  });
  out.push('</part-list>');
  score.parts.forEach((p, i) => {
    out.push(`<part id="P${i + 1}">`);
    p.measures.forEach((m, n) => {
      out.push(`<measure number="${escape(m.number ?? n + 1)}"${m.implicit ? ' implicit="yes"' : ''}>`);
      for (const b of m.barlines.filter((x) => x.location === 'left')) out.push(barline(b));
      let at = 0;
      const moveTo = (target) => {
        if (target > at) out.push(`<forward><duration>${target - at}</duration></forward>`);
        if (target < at) out.push(`<backup><duration>${at - target}</duration></backup>`);
        at = target;
      };
      // Events stay in model order; a change of attributes or tempo goes in as soon as time reaches it.
      const marks = [...m.attributes.map((a) => ({ at: units(a.at), xml: attributes(a, divisions) })),
        ...m.tempos.map((t) => ({ at: units(t.at), xml: `<direction>${`<direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${t.quarterBpm}</per-minute></metronome></direction-type>`}<sound tempo="${t.quarterBpm}"/></direction>` }))]
        .sort((a, b) => a.at - b.at);
      if (n === 0 && !m.attributes.length) marks.unshift({ at: 0, xml: attributes({}, divisions) });
      else if (n === 0) marks[0].xml = marks[0].xml.includes('<divisions>') ? marks[0].xml : attributes({}, divisions) + marks[0].xml;
      for (const e of m.events) {
        const onset = units(e.onset);
        while (marks.length && marks[0].at <= onset) { const mark = marks.shift(); moveTo(mark.at); out.push(mark.xml); }
        if (!e.chord) moveTo(onset);
        out.push(note(e, units(e.dur)));
        if (!e.chord) at += units(e.dur);
      }
      for (const mark of marks) { moveTo(mark.at); out.push(mark.xml); }
      moveTo(units(m.length));
      for (const b of m.barlines.filter((x) => x.location !== 'left')) out.push(barline(b));
      out.push('</measure>');
    });
    out.push('</part>');
  });
  out.push('</score-partwise>');
  return out.join('\n');
}

function attributes(a, divisions) {
  return '<attributes>' + tag('divisions', divisions)
    + (a.key ? tag('key', tag('fifths', a.key.fifths ?? undefined) + tag('mode', a.key.mode)) : '')
    + (a.time ? tag('time', a.time.beats === undefined ? '<senza-misura/>' : tag('beats', a.time.beats) + tag('beat-type', a.time.beatType)) : '')
    + tag('staves', a.staves)
    + (a.clefs || []).map((c) => tag('clef', tag('sign', c.sign) + tag('line', c.line) + (c.octave ? tag('clef-octave-change', c.octave) : ''), ` number="${c.staff}"`)).join('')
    + (a.transpose ? tag('transpose', tag('diatonic', a.transpose.diatonic) + tag('chromatic', a.transpose.chromatic) + (a.transpose.octave ? tag('octave-change', a.transpose.octave) : '')) : '')
    + '</attributes>';
}

function note(e, duration) {
  const pitch = e.rest ? '<rest/>'
    : e.unpitched ? tag('unpitched', tag('display-step', e.step) + tag('display-octave', e.oct))
    : tag('pitch', tag('step', e.step) + (e.alter ? tag('alter', e.alter) : '') + tag('octave', e.oct));
  const [actual, normal] = e.tuplet ? e.tuplet.split(':') : [];
  const notations = (e.slurStop ? '<slur type="stop"/>'.repeat(e.slurStop) : '') + (e.slurStart ? '<slur type="start"/>'.repeat(e.slurStart) : '')
    + (e.tieStop ? '<tied type="stop"/>' : '') + (e.tieStart ? '<tied type="start"/>' : '');
  return '<note>' + (e.grace ? '<grace/>' : '') + (e.cue ? '<cue/>' : '') + (e.chord ? '<chord/>' : '') + pitch
    + (e.grace ? '' : tag('duration', duration))
    + (e.tieStop ? '<tie type="stop"/>' : '') + (e.tieStart ? '<tie type="start"/>' : '')
    + tag('voice', escape(e.voice)) + tag('type', e.type) + '<dot/>'.repeat(e.dots)
    + (e.tuplet ? tag('time-modification', tag('actual-notes', actual) + tag('normal-notes', normal)) : '')
    + tag('staff', e.staff) + (notations ? tag('notations', notations) : '') + '</note>';
}

function barline(b) {
  return `<barline location="${b.location}">`
    + (b.ending ? `<ending number="${escape(b.ending.number)}" type="${b.ending.type}"/>` : '')
    + (b.repeat ? `<repeat direction="${b.repeat.direction}"${b.repeat.times !== 2 ? ` times="${b.repeat.times}"` : ''}/>` : '')
    + '</barline>';
}

module.exports = { write };
