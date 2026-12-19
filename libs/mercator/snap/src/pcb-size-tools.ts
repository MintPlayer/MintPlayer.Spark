import type { CommandRun } from './command-session';
import { PCB_ROUTE_DIALOG, routeCommand, viaCommand, type RouteBoard } from './pcb-route';
import { nearestVia, sizeLimits, type PcbSizes, type SizeLimit } from './pcb-rules';

// TRACKSIZE and VIASIZE (docs/mercator_pcb_quality_PRD.md Q-D21e): ROUTE and VIA that ask for the size first. The board draws with that size from
// then on, and the page remembers it for the next board of the same maker. ROUTE and VIA themselves never ask.

type Io = Parameters<CommandRun>[0];

/** A size in mm as a message shows it. */
const mm = (size: number): string => String(Math.round(size * 1000) / 1000);

const read = (io: Io, prompt: string): Promise<RouteBoard | null> => io.dialog<RouteBoard>({ prompt, dialog: PCB_ROUTE_DIALOG });

/** What the board's maker wants of these sizes; nothing without one. */
const limitsOf = ({ maker }: RouteBoard, sizes: PcbSizes): ReturnType<typeof sizeLimits> => (maker === undefined ? {} : sizeLimits(maker, sizes));

const say = (io: Io, { atLeast, oneOf }: SizeLimit): void => io.say(oneOf === undefined ? `pcbSizeAtLeast:${mm(atLeast ?? 0)}` : `pcbSizeOneOf:${oneOf.map(mm).join(', ')}`);

/** A size typed or taken with Enter; one the maker can't make is asked for again, with what they want. Null when there is no answer. */
async function askSize(io: Io, prompt: string, wanted: number, limit: (size: number) => SizeLimit | undefined, fills?: readonly string[]): Promise<number | null> {
  for (;;) {
    const size = await io.length({ prompt, default: wanted, ...(fills === undefined ? {} : { fills }) });
    if (typeof size !== 'number' || size <= 0) return null;
    const refused = limit(size);
    if (refused === undefined) return size;
    say(io, refused);
  }
}

const sizesOfBoard = ({ rules }: RouteBoard): PcbSizes => ({ clearance: rules.clearance, trackWidth: rules.width, viaDiameter: rules.viaDiameter, viaDrill: rules.viaDrill });

export const trackSizeCommand: CommandRun = async (io) => {
  const board = await read(io, 'pcbTrackSize');
  if (board === null) return;
  const sizes = sizesOfBoard(board);
  const trackWidth = await askSize(io, 'pcbTrackSize', sizes.trackWidth, (size) => limitsOf(board, { ...sizes, trackWidth: size }).trackWidth);
  if (trackWidth === null) return;
  io.modify('pcbTrackSize', [], { kind: 'pcb', op: { op: 'sizes', sizes: { trackWidth } } });
  await routeCommand(io);
};

export const viaSizeCommand: CommandRun = async (io) => {
  const board = await read(io, 'pcbViaSize');
  if (board === null) return;
  const sizes = sizesOfBoard(board);
  const drills = board.maker?.viaDrills ?? [];
  // The hole goes first: the ring of copper round it says how wide the copper is at least.
  const nearest = board.maker === undefined ? sizes.viaDrill : nearestVia(board.maker, sizes.viaDiameter, sizes.viaDrill).drill;
  const viaDrill = await askSize(io, drills.length === 0 ? 'pcbViaDrill' : 'pcbViaDrillOf', nearest, (size) => limitsOf(board, { ...sizes, viaDrill: size }).viaDrill, drills.length === 0 ? undefined : [drills.map(mm).join(', ')]);
  if (viaDrill === null) return;
  const ring = (size: number): SizeLimit | undefined => limitsOf(board, { ...sizes, viaDrill, viaDiameter: size }).viaDiameter ?? (size > viaDrill ? undefined : { atLeast: viaDrill });
  const viaDiameter = await askSize(io, 'pcbViaSize', ring(sizes.viaDiameter) === undefined ? sizes.viaDiameter : (ring(sizes.viaDiameter)!.atLeast ?? sizes.viaDiameter), ring);
  if (viaDiameter === null) return;
  io.modify('pcbViaSize', [], { kind: 'pcb', op: { op: 'sizes', sizes: { viaDiameter, viaDrill } } });
  await viaCommand(io);
};
