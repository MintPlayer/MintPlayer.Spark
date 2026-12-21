import { CaseOutline, EnclosureCase, fromRecords, PcbConnectionKind, type CadDocument, type PcbBoard, type PcbImplementation } from '@mintplayer/mercator-cad';
import {
  areaOf,
  bodiesOf,
  bodyCorners,
  boardKey,
  boughtCase,
  boxOf,
  cableEnd,
  caseOf,
  contacts,
  enclosureSolid,
  planOf,
  plateRing,
  poseBoards,
  settingOfBoard,
  type Box2,
  type EnclosureSolid,
  type PosedBoard,
  type Ring,
  type Stacked,
  type StandingBoard,
} from '@mintplayer/mercator-enclosure';
import { connectorFamily, litCopper } from '@mintplayer/mercator-pcb';
import { countsBack, isCable, linkShapeOf, referencePlacement, ringOf, shownReferences, unitsPerMetreOfDocument } from '@mintplayer/mercator-snap';
import { meshBounds, meshDefects, meshVolume, transformPoint, type MeshData, type Model3D } from '@mintplayer/mercator-view3d';
import type { Board3DFacts } from '../annotate/annotation.protocol';
import { CASE_FLOOR_LAYER, CASE_LID_LAYER } from './case-layers';
import { DesignIn3D, plugOnBoard, stacksOf, type BoardIn3D } from './read-design';
import type { AssembledBoard, AssembledCable, AssembledCase, AssembledUnit, Assembly, AssemblyAsk, AssemblyDrawing, DesignChecks } from './assembly.protocol';

// What stands in an enclosure, and what stands beside it (docs/mercator_multi_board_PRD.md D20-D25, D36, §8.4): the assembly worker's work, without
// the worker. It keeps the drawings it was given, and what was read of them, until a newer one of the same comes.

/** Where the loose boards stand beside the enclosures is the page's; here each is at its own origin. */
const LYING = [1, 0, 0, 1, 0, 0] as const;

class EnclosureIn3D {
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly document: CadDocument;
  /** From the drawing's unit to mm. */
  readonly mm: number;
  readonly shapes: readonly { readonly handle: string; readonly ring: Ring }[];
  readonly lidShapes: readonly Ring[];
  readonly floorShapes: readonly Ring[];

  constructor({ key, id, name, records }: AssemblyDrawing) {
    this.key = key;
    this.id = id;
    this.name = name;
    this.document = fromRecords(records);
    this.mm = 1000 / unitsPerMetreOfDocument(this.document);
    const closed = (this.document.modelSpace()?.entities ?? []).flatMap((entity) => {
      const shape = linkShapeOf(entity, this.mm);
      return shape === null ? [] : [{ handle: shape.handle, layer: (entity.layer?.name ?? '').toUpperCase(), ring: ringOf(shape.polyline).flat() as Ring }];
    });
    const on = (layer: string) => closed.filter((shape) => shape.layer === layer.toUpperCase()).map(({ ring }) => ring);
    this.lidShapes = on(CASE_LID_LAYER);
    this.floorShapes = on(CASE_FLOOR_LAYER);
    this.shapes = closed
      .filter(({ layer }) => layer !== CASE_LID_LAYER.toUpperCase() && layer !== CASE_FLOOR_LAYER.toUpperCase())
      .sort((a, b) => Math.abs(areaOf(b.ring)) - Math.abs(areaOf(a.ring)));
  }
}

/** A board where it stands, with what it is. */
interface Stands {
  readonly standing: StandingBoard;
  readonly design: DesignIn3D;
  readonly read: BoardIn3D;
  readonly implementation: PcbImplementation | null;
  readonly copy: string | null;
}

/** A board that an enclosure's drawing shows, or that stands on one it shows. */
interface Shown {
  readonly design: DesignIn3D;
  readonly board: PcbBoard;
  readonly implementation: PcbImplementation | null;
  readonly placed: StandingBoard['placed'];
  readonly copy: string | null;
}

const implementationOf = ({ design }: DesignIn3D, board: number): PcbImplementation | null => design?.implementations.find(({ boards }) => boards.includes(board)) ?? null;

export class AssemblyDesk {
  private readonly drawings = new Map<string, AssemblyDrawing>();
  private readonly designs = new Map<string, DesignIn3D>();
  private readonly enclosures = new Map<string, EnclosureIn3D>();
  private readonly models = new Map<string, Model3D | null>();

  /** A drawing, or a newer state of one. */
  take(drawing: AssemblyDrawing): void {
    this.drawings.set(drawing.key, drawing);
    this.designs.delete(drawing.key);
    this.enclosures.delete(drawing.key);
  }

  takeModel(key: string, model: Model3D | null): void {
    this.models.set(key, model);
  }

  private designOf(key: string): DesignIn3D | null {
    let design = this.designs.get(key);
    const drawing = this.drawings.get(key);
    if (design === undefined && drawing !== undefined) this.designs.set(key, (design = new DesignIn3D(drawing)));
    return design === undefined || design.design === null ? null : design;
  }

  private enclosureOf(key: string): EnclosureIn3D | null {
    let enclosure = this.enclosures.get(key);
    const drawing = this.drawings.get(key);
    if (enclosure === undefined && drawing !== undefined) this.enclosures.set(key, (enclosure = new EnclosureIn3D(drawing)));
    return enclosure ?? null;
  }

  /** Null when `goOn` says that nobody waits for it any more; it is asked before each board is read. */
  async assemble(ask: AssemblyAsk, goOn: () => Promise<boolean> = async () => true): Promise<Assembly | null> {
    const designs = ask.designs.flatMap((key) => this.designOf(key) ?? []);
    const wanted = (design: DesignIn3D, implementation: PcbImplementation | null): boolean => {
      const chosen = ask.implementations[design.key];
      return chosen === undefined || implementation === null || implementation.id === chosen;
    };
    const units: { readonly unit: AssembledUnit; readonly stands: readonly Stands[]; readonly posed: readonly PosedBoard[] }[] = [];
    const inside = new Set<string>();
    const looks = new Map<string, Board3DFacts>();

    const readAll = async (shown: readonly Shown[], settings: EnclosureCase | null): Promise<Stands[] | null> => {
      const stands: Stands[] = [];
      for (const { design, board, implementation, placed, copy } of shown) {
        if (!(await goOn())) return null;
        const read = await design.board(board);
        const name = { design: design.id, board: board.id };
        const { height, stand, apart } = settingOfBoard(settings ?? new EnclosureCase(), { ...name, copy });
        stands.push({ design, read, implementation, copy, standing: { ...name, body: read.body, placed, height, stand, apart } });
        const look = design.lookOf(board.id);
        if (!ask.have.includes(look)) looks.set(look, read.facts);
      }
      return stands;
    };
    const boardsOf = (stands: readonly Stands[], posed: readonly PosedBoard[], stacks: readonly Stacked[], floor: number): AssembledBoard[] =>
      posed.flatMap((board) => {
        const own = stands.find(({ standing }) => standing.design === board.design && standing.board === board.board && standing.placed === board.placed);
        if (own === undefined) return [];
        const { design, read, implementation, copy } = own;
        const { matrix, group, level } = board;
        const lit = new Set(ask.lit[design.key] ?? []);
        const plate = plateRing(board.body);
        const unedged = board.body.outlines.length === 0;
        const empty = unedged && board.body.parts.length === 0;
        return [
          {
            design: board.design,
            board: board.board,
            designKey: design.key,
            designName: design.name,
            name: read.board.name,
            among: (implementation?.boards ?? [board.board]).map((id) => ({ id })),
            look: design.lookOf(board.board),
            copy,
            matrix: [...matrix],
            group,
            level,
            height: Math.min(...bodyCorners({ ...board.body, outlines: [plate], parts: [] }).map((corner) => transformPoint(matrix, corner)[2])) - floor,
            upsideDown: matrix[10] < -0.5,
            inStack: stacks.some((stack) => stack.design === board.design && stack.boards.length > 1 && stack.boards.some((one) => one.board === board.board)),
            connectors: board.body.connectors.map(({ designator, inside: hidden }) => ({ designator, inside: hidden })),
            lit: lit.size === 0 ? [] : litCopper(read.fab, lit, board.body.thickness),
            plate: unedged && !empty ? boxOf([plate]) : null,
            empty,
          },
        ];
      });

    for (const key of ask.enclosures) {
      const enclosure = this.enclosureOf(key);
      if (enclosure === null) continue;
      const givesEdge = designs.some(({ design }) => design!.boards.some(({ links }) => links.some((link) => link.sourceId === enclosure.id)));
      const settings = caseOf(enclosure.document.header.enclosure ?? new EnclosureCase());
      if (givesEdge && settings.outline !== CaseOutline.Edge) settings.outline = CaseOutline.Edge;
      const shown = shownIn(enclosure, designs).filter(({ design, implementation }) => wanted(design, implementation));
      for (const { design, board } of shown) inside.add(boardKey({ design: design.id, board: board.id }));
      const stands = await readAll(shown, settings);
      if (stands === null) return null;
      const stacks = stacksIn(shown);
      const model = settings.model === null ? null : (this.models.get(modelKeyOf(settings.model)) ?? null);
      const solid = enclosureSolid({
        settings,
        boards: stands.map(({ standing }) => standing),
        stacks,
        shapes: enclosure.shapes,
        lidShapes: enclosure.lidShapes,
        floorShapes: enclosure.floorShapes,
        bought: settings.model === null || model === null ? null : boughtCase(settings.model, model),
      });
      const floor = solid.made?.floorTop ?? settings.model?.floor ?? settings.floor;
      units.push({
        unit: {
          key,
          name: enclosure.name,
          box: boxRound(solid),
          enclosure: this.caseOf(enclosure, settings, givesEdge, solid),
          boards: boardsOf(stands, solid.boards, stacks, floor),
          problems: solid.problems,
        },
        stands,
        posed: solid.boards,
      });
    }

    for (const design of designs.filter(({ key }) => ask.others.includes(key))) {
      const implementation = design.design!.implementations.find(({ id }) => id === ask.implementations[design.key]) ?? design.design!.implementations[0] ?? null;
      const loose = design.design!.boards.filter(({ id }) => (implementation === null || implementation.boards.includes(id)) && !inside.has(boardKey({ design: design.id, board: id })));
      const stacks = implementation === null ? [] : stacksOf(design.id, implementation);
      while (loose.length > 0) {
        const [first] = loose;
        const stack = stacks.find(({ boards }) => boards.some(({ board }) => board === first.id));
        const together = loose.filter((board) => board === first || stack?.boards.some((one) => one.board === board.id));
        loose.splice(0, loose.length, ...loose.filter((board) => !together.includes(board)));
        const stands = await readAll(
          together.map((board) => ({ design, board, implementation, placed: board === first ? LYING : null, copy: null })),
          null,
        );
        if (stands === null) return null;
        const posed = poseBoards(
          stands.map(({ standing }) => standing),
          stacks,
          { floor: 0, least: 0 },
        );
        units.push({
          unit: {
            key: `${design.key}/${first.id}`,
            name: design.name,
            box: boxOfBoards(posed),
            enclosure: null,
            boards: boardsOf(stands, posed, stacks, 0),
            // D50: boards that are plugged together are checked without a case too.
            problems: posed.length < 2 ? [] : contacts({ boards: posed, case: null, lid: null, posts: [] }),
          },
          stands,
          posed,
        });
      }
    }
    // D50: the boards of the designs that aren't open in the page are checked here, once for each state of a design.
    const checks: DesignChecks[] = [];
    for (const key of ask.checks ?? []) {
      const design = this.designOf(key);
      if (design === null) continue;
      if (!(await goOn())) return null;
      // A check that fails leaves that design's boards without findings; the picture stands all the same.
      try {
        checks.push(await design.checks());
      } catch (error) {
        console.error(`The checks of ${key} failed.`, error);
      }
    }
    return { units: units.map(({ unit }) => unit), cables: cablesOf(units, ask.lit), looks, checks };
  }

  private caseOf(enclosure: EnclosureIn3D, settings: EnclosureCase, givesEdge: boolean, { made, case: body, lid, shape }: EnclosureSolid): AssembledCase {
    const sizeOf = (ring: Ring): [number, number] => {
      const [x0, y0, x1, y1] = boxOf([ring]) ?? [0, 0, 0, 0];
      return [x1 - x0, y1 - y0];
    };
    const defectsOf = (mesh: MeshData | null): number => {
      if (mesh === null) return 0;
      const { open, crowded } = meshDefects(mesh);
      return open + crowded;
    };
    const plastic = (mesh: MeshData | null): number => (mesh === null ? 0 : meshVolume(mesh) / 1000);
    const { model } = settings;
    const read = model === null ? undefined : this.models.get(modelKeyOf(model));
    return {
      settings,
      givesEdge,
      shapes: enclosure.shapes.map(({ handle, ring }) => {
        const [width, depth] = sizeOf(ring);
        return { handle, width, depth };
      }),
      shape,
      case: body,
      lid,
      made:
        made === null
          ? null
          : {
              outside: [...sizeOf(made.outside), made.top],
              inside: [...sizeOf(made.inside), made.lidBottom - made.floorTop],
              top: made.top,
              openings: made.openings,
              posts: made.posts.length,
              defects: { case: defectsOf(body), lid: defectsOf(lid) },
              plastic: { case: plastic(body), lid: plastic(lid) },
            },
      model: model === null ? null : { state: read === undefined ? 'wanted' : read === null ? 'failed' : 'read', file: model, bodies: read == null ? [] : bodiesOf(read) },
    };
  }
}

export const modelKeyOf = ({ drawing, file }: { readonly drawing: string; readonly file: string }): string => `${drawing}/${file}`;

/** The boards an enclosure's drawing shows, with those that are plugged into them. */
function shownIn(enclosure: EnclosureIn3D, designs: readonly DesignIn3D[]): Shown[] {
  return designs.flatMap((design): Shown[] => {
    const boards = design.design!.boards;
    const shown = boards.flatMap((board): Shown[] => {
      const implementation = implementationOf(design, board.id);
      // A board that has its edge from this drawing lies where that edge is, whatever the drawing shows of it.
      if (board.links.some((link) => link.sourceId === enclosure.id)) return [{ design, board, implementation, placed: [1, 0, 0, 1, 0, 0], copy: null }];
      return shownReferences(enclosure.document, design.id, { id: board.id, first: board === boards[0] }).flatMap(({ block, inserts }) =>
        inserts.map((insert): Shown => {
          const [a, b, c, d, e, f] = referencePlacement(block, insert);
          return { design, board, implementation, placed: [a, b, c, d, e * enclosure.mm, f * enclosure.mm], copy: insert.handle.toString(16).toUpperCase() };
        }),
      );
    });
    const here = new Set(shown.map(({ board }) => board.id));
    const plugged = design.design!.implementations.flatMap((implementation) =>
      implementation.stacks
        .filter((stack) => stack.boards.some(({ board }) => here.has(board)))
        .flatMap((stack) => stack.boards.filter(({ board }) => !here.has(board)).flatMap(({ board: id }) => boards.filter((board) => board.id === id)))
        .map((board): Shown => ({ design, board, implementation, placed: null, copy: null })),
    );
    return [...shown, ...plugged];
  });
}

function stacksIn(shown: readonly Shown[]): Stacked[] {
  const found = new Map<PcbImplementation, string>();
  for (const { design, implementation } of shown) if (implementation !== null) found.set(implementation, design.id);
  return [...found].flatMap(([implementation, design]) => stacksOf(design, implementation));
}

const NOTHING: Box2 = [0, 0, 0, 0];

const boxOfBoards = (boards: readonly PosedBoard[]): Box2 =>
  boxOf(
    boards.flatMap((board) => {
      const plan = planOf(board);
      return plan === null ? [] : [plan.plate.ring, ...plan.parts.map(({ ring }) => ring)];
    }),
  ) ?? NOTHING;

function boxRound({ boards, made, case: body }: EnclosureSolid): Box2 {
  if (made !== null) return boxOf([made.outside]) ?? NOTHING;
  const own = boxOfBoards(boards);
  const bounds = body === null ? null : meshBounds(body);
  if (bounds === null) return own;
  const all = boards.length === 0 ? [] : [own];
  return boxOf([...all, [bounds.min[0], bounds.min[1], bounds.max[0], bounds.max[1]]]) ?? NOTHING;
}

/** How thick a cable is: a foil, or the insulation round its wires. */
const FOIL_THICK = 0.3;
const WIRES_THICK = 0.9;

/** The cables between the boards that are here, also from one enclosure to another. */
function cablesOf(units: readonly { readonly unit: AssembledUnit; readonly stands: readonly Stands[]; readonly posed: readonly PosedBoard[] }[], lit: AssemblyAsk['lit']): AssembledCable[] {
  const implementations = new Map<PcbImplementation, DesignIn3D>();
  for (const { stands } of units) for (const { implementation, design } of stands) if (implementation !== null) implementations.set(implementation, design);
  return [...implementations].flatMap(([{ connections }, design]) => {
    const litNets = new Set(design.design!.nets.filter((net) => lit[design.key]?.includes(net.name)).map(({ id }) => id));
    return connections
      .filter(isCable)
      .flatMap((connection): AssembledCable[] => {
        const { name, kind, family, rows, pins, length, plugs, contacts } = connection;
        const flat = kind === PcbConnectionKind.Flat;
        const ends = plugs.flatMap(({ board, designator }) => {
          for (const { unit, stands, posed } of units) {
            const at = posed.find((one) => one.design === design.id && one.board === board);
            const read = stands.find(({ standing }) => standing.design === design.id && standing.board === board)?.read;
            const plug = read === undefined ? null : plugOnBoard(read, designator, flat);
            if (at === undefined || plug === null) continue;
            const [ahead, aside] = plug.along;
            return [{ unit: unit.key, board: `${design.id}/${board}`, ...cableEnd(at.matrix, countsBack(connection, board) ? { ...plug, along: [-ahead, -aside] } : plug) }];
          }
          return [];
        });
        // A wire for each contact: its pitch is half of the plug's, for a plug with two rows.
        return ends.length < 2 ? [] : [{ name, width: (pins * connectorFamily(family).pitch) / rows, thickness: flat ? FOIL_THICK : WIRES_THICK, length, lit: contacts.some(({ net }) => litNets.has(net)), ends }];
      });
  });
}
