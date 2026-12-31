import { instrumentShape, PcbInstrument, PcbInstrumentKind, XYZ, type Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandOption, type CommandRun } from './command-session';
import { nearestJoint } from './schematic-grid';

// Placing the instruments of the simulation on a sheet (docs/mercator_simulation_PRD.md D2, D7). The worker gives each its name.

/** The command that places each kind, and what it is typed as. */
export const INSTRUMENT_TOOLS: readonly (readonly [id: string, alias: string, kind: PcbInstrumentKind])[] = [
  ['pcbSupply', 'SUPPLY', PcbInstrumentKind.Supply],
  ['pcbMultimeter', 'MULTIMETER', PcbInstrumentKind.Multimeter],
  ['pcbProbe', 'PROBE', PcbInstrumentKind.Probe],
  ['pcbOscilloscope', 'SCOPE', PcbInstrumentKind.Oscilloscope],
  ['pcbGenerator', 'FUNCGEN', PcbInstrumentKind.Generator],
  ['pcbSource', 'ACSOURCE', PcbInstrumentKind.Source],
  ['pcbBode', 'BODE', PcbInstrumentKind.Bode],
  ['pcbWattmeter', 'WATTMETER', PcbInstrumentKind.Wattmeter],
  ['pcbLogicAnalyser', 'LOGICANALYZER', PcbInstrumentKind.LogicAnalyser],
  ['pcbClock', 'CLOCK', PcbInstrumentKind.Clock],
  ['pcbWordGenerator', 'WORDGEN', PcbInstrumentKind.WordGenerator],
];

const ROTATE: CommandOption = { key: 'rotate', alias: 'R' };

/** An instrument's picture as lines, for the cursor. */
function ghost(kind: PcbInstrumentKind, [x, y]: Vec2, rotation: number): Draft[] {
  const { lines, circles, at } = instrumentShape(Object.assign(new PcbInstrument(), { kind, rotation, location: new XYZ(x, y, 0) }));
  return [
    ...lines.map(([ax, ay, bx, by]): Draft => ({ kind: 'line', from: at(ax, ay), to: at(bx, by) })),
    ...circles.map(([cx, cy, radius]): Draft => ({ kind: 'circle', center: at(cx, cy), radius })),
  ];
}

/** Places instruments of one kind click by click, with R to turn them a quarter. Enter ends. */
export const instrumentCommand =
  (id: string, kind: PcbInstrumentKind): CommandRun =>
  async (io) => {
    const grid = (point: Vec2): Vec2 => nearestJoint(point, io.offGridJoints?.() ?? []);
    let rotation = 0;
    for (;;) {
      const answer = await io.point({ prompt: 'pcbInstrumentAt', enter: true, constrain: grid, options: [ROTATE], preview: (cursor) => ghost(kind, grid(cursor), rotation) });
      if (isOption(answer, 'rotate')) {
        rotation = (rotation + Math.PI / 2) % (2 * Math.PI);
        continue;
      }
      if (!isPoint(answer)) return;
      const [x, y] = grid(answer);
      io.draw(id, [{ kind: 'point', at: [x, y], pcb: { kind: 'instrument', members: { kind, rotation } } }]);
    }
  };
