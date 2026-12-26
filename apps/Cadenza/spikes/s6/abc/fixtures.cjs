'use strict';
// Hand-written, made up for this spike (no tune from anywhere). Expected notes are the PLAYED order,
// each "pitch:length", pitch spelled with # / b, length as a fraction of a whole note; "r" is a rest.
// "+" joins the notes of a chord and "~" marks a note that starts a tie.

const head = (k = 'C', m = '4/4', l = '1/8') => `X:1\nT:f\nM:${m}\nL:${l}\nK:${k}\n`;

module.exports = [
  { name: 'key signature D', abc: head('D') + 'FCcf|', expect: 'F#4:1/8 C#4:1/8 C#5:1/8 F#5:1/8' },
  { name: 'key Edor and Gm', abc: head('Edor') + 'FC|[K:Gm] BEe|', expect: 'F#4:1/8 C#4:1/8 Bb4:1/8 Eb4:1/8 Eb5:1/8' },
  { name: 'accidental lasts to the bar, same octave only', abc: head() + '^F F f|F|', expect: 'F#4:1/8 F#4:1/8 F5:1/8 F4:1/8' },
  { name: 'natural and double', abc: head('D') + '=F F|F ^^F __B|', expect: 'F4:1/8 F4:1/8 F#4:1/8 F##4:1/8 Bbb4:1/8' },
  { name: 'octave marks and lengths', abc: head() + "C, c' C,, C2 C/ C3/2 C//", expect: "C3:1/8 C6:1/8 C2:1/8 C4:1/4 C4:1/16 C4:3/16 C4:1/32" },
  { name: 'default unit length from meter', abc: 'X:1\nT:f\nM:2/4\nK:C\nCD|', expect: 'C4:1/16 D4:1/16' },
  { name: 'triplet', abc: head() + '(3CDE F', expect: 'C4:1/12 D4:1/12 E4:1/12 F4:1/8' },
  { name: 'duplet in 6/8 and (p:q:r', abc: head('C', '6/8') + '(2CD (3:2:2E2F (5CDEFG', expect: 'C4:3/16 D4:3/16 E4:1/6 F4:1/12 C4:3/40 D4:3/40 E4:3/40 F4:3/40 G4:3/40' },
  { name: 'broken rhythm', abc: head() + 'C>D E<F G>>A', expect: 'C4:3/16 D4:1/16 E4:1/16 F4:3/16 G4:7/32 A4:1/32' },
  { name: 'tie over a barline keeps the accidental', abc: head() + '^F2-|F2 F|', expect: 'F#4~:1/4 F#4:1/4 F4:1/8' },
  { name: 'chord', abc: head('G') + '[CEF]2 [c2e2]', expect: 'C4+E4+F#4:1/4 C5+E5:1/4' },
  { name: 'chord with inner and outer length', abc: head() + '[C2E2]3/2 [CE]4-|[CE]', expect: 'C4+E4:3/8 C4~+E4~:1/2 C4+E4:1/8' },
  { name: 'rests and whole-bar rest', abc: head() + 'z2 C2 z4|Z|C', expect: 'r:1/4 C4:1/4 r:1/2 r:1/1 C4:1/8' },
  { name: 'simple repeat', abc: head() + '|:CD:|E', expect: 'C4:1/8 D4:1/8 C4:1/8 D4:1/8 E4:1/8' },
  { name: 'repeat without a start', abc: head() + 'CD:|E|]', expect: 'C4:1/8 D4:1/8 C4:1/8 D4:1/8 E4:1/8' },
  { name: 'first and second ending', abc: head() + '|:C|1 D:|2 E|]', expect: 'C4:1/8 D4:1/8 C4:1/8 E4:1/8' },
  { name: 'endings with [1 [2 and two parts', abc: head() + '|:C [1 D:|[2 E||\n|:F|[1 G:|[2 A|]', expect: 'C4:1/8 D4:1/8 C4:1/8 E4:1/8 F4:1/8 G4:1/8 F4:1/8 A4:1/8' },
  { name: 'double repeat ::', abc: head() + '|:C::D:|', expect: 'C4:1/8 C4:1/8 D4:1/8 D4:1/8' },
  { name: 'decorations, slurs, grace, chord symbols', abc: head() + '"Am"~C (DE) {fg}A !trill!B .c uG', expect: 'C4:1/8 D4:1/8 E4:1/8 A4:1/8 B4:1/8 C5:1/8 G4:1/8' },
  { name: 'inline meter and unit change', abc: head() + 'C|[M:3/4][L:1/4]D|Z|', expect: 'C4:1/8 D4:1/4 r:3/4' },
  { name: 'key change on its own line', abc: head('C') + 'F|\nK:D\nF|', expect: 'F4:1/8 F#4:1/8' },
  { name: 'line continuation and comment', abc: head() + 'CD \\\n% a comment\nEF|', expect: 'C4:1/8 D4:1/8 E4:1/8 F4:1/8' },
  { name: 'bass clef keeps sounding pitch', abc: head('F clef=bass') + 'B,,D,F,|', expect: 'Bb2:1/8 D3:1/8 F3:1/8' },
];
