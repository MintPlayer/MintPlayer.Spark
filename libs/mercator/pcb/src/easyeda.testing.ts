// Fixtures for the EasyEDA reader's tests (docs/mercator_pcb_PRD.md §2.4): written by hand from EasyEDA's published document format. No file of
// EasyEDA's (and no library of theirs) is in this repository. Units are 10 mil; y is down; a part's shapes are about its origin.

const doc = (docType: string, shape: string[], extra: Record<string, unknown> = {}, para: Record<string, string> = {}, x = 0, y = 0) =>
  JSON.stringify({ editorVersion: '6.5.0', docType, head: { docType, c_para: para, x, y }, canvas: 'CA~1000~1000~#FFFFFF~yes~#CCCCCC~10~1000~1000~line~10~pixel~5~400~300', shape, ...extra });

// A resistor's symbol: a body of 20 x 20 at the origin (400, 300), a pin on each side that reaches 20 into the body, a value text and an arc.
export const SYMBOL = doc(
  '2',
  [
    'R~390~290~0~0~20~20~#880000~1~0~none~gge1~0',
    'P~show~0~1~370~300~0~gge2~0^^370~300^^M 370 300 h 20~#880000^^1~0~0~0~A~start^^1~0~0~0~1~end',
    'P~show~3~2~430~300~180~gge3~0^^430~300^^M 430 300 h 20~#880000^^0~0~0~0~B~end^^1~0~0~0~2~start',
    'T~N~400~285~0~#000080~~7pt~~~~comment~R~1~middle~gge4~0',
    'PT~M 400 330 A 10 10 0 0 1 410 340~#880000~1~0~none~gge5~0',
  ],
  {},
  { name: 'R', pre: 'R?' },
  400,
  300,
);

// A DIP-style footprint: a plated round pad, a hole, a polygon SMD pad, a silkscreen circle.
export const FOOTPRINT = doc(
  '4',
  [
    'PAD~ELLIPSE~4000~3000~8~8~11~~1~2~~0~gge1~0~~Y~0',
    'PAD~OVAL~4050~3000~12~8~11~~2~2~~0~gge2~4~4040 3000 4060 3000~Y~0',
    'PAD~POLYGON~4025~3020~10~10~1~~3~0~4020 3015 4030 3015 4030 3025 4020 3025~0~gge3~0~~Y~0',
    'CIRCLE~4025~3000~5~1~3~gge4~0',
    'HOLE~4025~2980~4~gge5~0',
    'SVGNODE~{"attrs":{"c_origin":"4000,3000"}}',
  ],
  {},
  { package: 'DIP2', pre: 'U?' },
  4000,
  3000,
);

const R1 =
  'LIB~500~300~package`R0603`name`R`pre`R?`~0~~gge10~0#@$R~490~290~0~0~20~20~#880000~1~0~none~g1~0' +
  '#@$P~show~0~1~470~300~0~g2~0^^470~300^^M 470 300 h 20~#880000^^1~0~0~0~A~start^^1~0~0~0~1~end' +
  '#@$P~show~0~2~530~300~180~g5~0^^530~300^^M 530 300 h 20~#880000^^1~0~0~0~B~end^^1~0~0~0~2~start' +
  '#@$T~P~500~280~0~#000080~~7pt~~~~comment~R1~1~middle~g3~0#@$T~N~500~320~0~#000080~~7pt~~~~comment~10k~1~middle~g4~0';
// The same symbol, a hundred units to the right.
const R2 =
  'LIB~600~300~package`R0603`name`R`pre`R?`~0~~gge11~0#@$R~590~290~0~0~20~20~#880000~1~0~none~g1~0' +
  '#@$P~show~0~1~570~300~0~g2~0^^570~300^^M 570 300 h 20~#880000^^1~0~0~0~A~start^^1~0~0~0~1~end' +
  '#@$P~show~0~2~630~300~180~g5~0^^630~300^^M 630 300 h 20~#880000^^1~0~0~0~B~end^^1~0~0~0~2~start' +
  '#@$T~P~600~280~0~#000080~~7pt~~~~comment~R2~1~middle~g3~0#@$T~N~600~320~0~#000080~~7pt~~~~comment~4k7~1~middle~g4~0';

// A schematic with two resistors joined by a wire, a net label, a ground flag, a junction, a text and a bus.
export const SCHEMATIC = doc('1', [
  R1,
  R2,
  'W~530 300 570 300~#008800~1~0~none~g20~0',
  'N~550~300~0~#0000FF~NET1~g21~start~550~290~Verdana~7pt~0',
  'F~part_netLabel_gnD~470~330~0~g22~0^^470~330^^GND~#000000~480~335~0~start~1~Verdana~7pt',
  'J~550~300~2.5~#CC0000~g23~0',
  'T~L~450~250~0~#000000~~9pt~~~~comment~Hello~1~start~g24~0',
  'B~450 400 500 400~#008800~1~0~none~g25~0',
]);

const board = (parts: string[]) =>
  doc(
    '3',
    [
      'TRACK~1~10~~4000 3000 4100 3000 4100 3100 4000 3100 4000 3000~g1~0',
      'TRACK~2~1~NET1~4010 3010 4050 3010~g2~0',
      'VIA~4050~3010~3~NET1~1.2~g3~0',
      'HOLE~4090~3090~3~g4~0',
      'COPPERAREA~1~2~GND~M 4010 3050 L 4090 3050 L 4090 3090 L 4010 3090 Z~10~solid~g5~spoke~none~~0',
      ...parts,
    ],
    { DRCRULE: { Default: { clearance: 6 } } },
  );

// A top footprint turned 90 degrees, and one on the bottom whose own shapes are mirrored: both are the same package.
const F1 =
  'LIB~4030~3010~package`R0603`~90~~g6~0#@$PAD~RECT~4030~3010~10~12~1~NET1~1~0~~0~g7~0~~Y~0#@$PAD~RECT~4050~3010~10~12~1~~2~0~~0~g8~0~~Y~0' +
  '#@$TRACK~1~3~~4020 3000 4060 3000~g9~0#@$TEXT~P~4040~2995~0.6~0~~3~~4.5~R1~M 0 0~~g10~0';
const F2 =
  'LIB~4070~3070~package`R0603`~0~~g11~0#@$PAD~RECT~4070~3070~10~12~2~NET1~1~0~~0~g12~0~~Y~0#@$PAD~RECT~4050~3070~10~12~2~~2~0~~0~g13~0~~Y~0' +
  '#@$TRACK~1~4~~4080 3060 4040 3060~g14~0#@$TEXT~P~4060~3055~0.6~0~~4~~4.5~R2~M 0 0~~g15~0';

export const BOARD = board([F1, F2]);

// The same, with the four footprint shapes only on a four-copper-layer board (an inner track).
export const BOARD_INNER = board([F1, 'TRACK~1~21~NET1~4010 3020 4050 3020~g30~0']);

export const API_SYMBOL = JSON.stringify({ success: true, result: { dataStr: JSON.parse(SYMBOL) } });
export const API_FOOTPRINT_STRING = JSON.stringify({ success: true, result: { docType: 4, dataStr: FOOTPRINT } });
export const PROJECT = JSON.stringify({
  title: 'demo',
  schematics: [{ docType: 1, title: 'Sheet 1', dataStr: JSON.parse(SCHEMATIC) }],
  pcbs: [{ docType: 3, title: 'Board', dataStr: JSON.parse(BOARD) }],
});
