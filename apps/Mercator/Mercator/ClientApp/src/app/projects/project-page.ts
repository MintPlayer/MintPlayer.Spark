import type { StatedDesign } from '../viewer/annotate/annotation.protocol';
import type { ProjectOrigin } from './project-coordinates';
import type { DocumentCard } from './project-overview';

// The pure half of the project page (docs/mercator_pcb_PRD.md D21, §5.8 J3): what the server's overview says, grouped and named for
// the page. The server reads only metadata (D32): names, kinds, modified times, the links a drawing holds, and a design's boards.

/** What a member is: a drawing of any kind, a PCB component, a code library or a point cloud. */
export type MemberType = 'drawing' | 'component' | 'codeLibrary' | 'pointCloud';

/** What the server knows of a point cloud (docs/mercator_point_clouds_PRD.md D1): never its points. */
export interface MemberCloud {
  readonly points: number;
  /** Null for one with a system of its own. */
  readonly crs: string | null;
  /** How many metres its unit is. */
  readonly unit: number;
  /** In its unit. */
  readonly box: { readonly minX: number; readonly minY: number; readonly minZ: number; readonly maxX: number; readonly maxY: number; readonly maxZ: number };
  readonly files: readonly { readonly name: string; readonly points: number }[];
  /** Says which files it was made of, whatever their names are. */
  readonly fingerprint: string;
  /** The tiles are on the server too (field notes PRD D55): a browser without them fetches them. */
  readonly stored?: boolean;
}

/** One document of a project, as `GET /api/mercator/projects/{key}` has it. */
export interface ProjectMember {
  readonly type: MemberType;
  readonly kind: string;
  readonly id: string;
  readonly key: string;
  /** Null when the document no longer exists. */
  readonly name: string | null;
  readonly modified: string | null;
  readonly available: boolean;
  /** What a PCB design holds, as its editor stated it (docs/mercator_multi_board_PRD.md D27). */
  readonly design?: StatedDesign | null;
  /** Of a point cloud. */
  readonly cloud?: MemberCloud | null;
}

/** The state of a link: up to date, updates waiting (the source changed after the copy), frozen, or no longer available. */
export type LinkState = 'upToDate' | 'updatesWaiting' | 'frozen' | 'unavailable';

/** One link a member drawing holds. */
export interface ProjectLink {
  readonly holderId: string;
  readonly holderKey: string;
  readonly holderName: string;
  readonly sourceId: string | null;
  readonly sourceKey: string | null;
  readonly sourceName: string | null;
  /** Whether the source is one of the project's members too. */
  readonly sourceInProject: boolean;
  readonly kind: string;
  /** The board it is about: the source's that the holder shows, or the holder's own that has its edge from the source. Null for no board in particular. */
  readonly board: number | null;
  readonly sourceModified: string;
  readonly currentModified: string | null;
  readonly frozen: boolean;
  readonly updatesWaiting: boolean;
  readonly conflicts: number;
  readonly state: LinkState;
}

/** Where something stands in the project's 3D view (docs/mercator_multi_board_PRD.md D36): its left front corner, in mm. */
export interface ProjectPlace {
  /** The key of a drawing, or a design's key with a board's number. */
  readonly unit: string;
  readonly x: number;
  readonly y: number;
  /** How high its own height 0 stands, in mm. */
  readonly z: number;
  /** How far it is turned about that corner, in degrees, counter-clockwise seen from above. */
  readonly turn: number;
}

/** The overview of a project. */
export interface ProjectOverview {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string | null;
  readonly members: readonly ProjectMember[];
  readonly links: readonly ProjectLink[];
  readonly places: readonly ProjectPlace[];
  /** The point that lies at 0 in its 3D view; null until a drawing with coordinates was shown there. */
  readonly origin: ProjectOrigin | null;
}

/** What the project's channel says (D31): how it stands from now on, and then each document that was stored or deleted. */
export type ProjectNews = { type: 'state' } | { type: 'changed'; id: string };

/** The documents the page shows something of: the project, its members, and what these copy from. */
export const documentsOf = ({ id, members, links }: ProjectOverview): string[] => [...new Set([id, ...members.map((member) => member.id), ...links.flatMap(({ sourceId }) => sourceId ?? [])])].sort();

/** A document the Add picker offers. */
export interface Candidate {
  readonly type: MemberType;
  readonly kind: string;
  readonly id: string;
  readonly key: string;
  readonly name: string;
}

/** A group of the page: the members of one kind, and where the Add picker finds more of them. */
export interface MemberGroup {
  readonly kind: string;
  readonly type: MemberType;
  /** The translation key of the group's heading. */
  readonly label: string;
}

/** The groups in the order the page shows them (the PRD's: drawings, point clouds, style drawings, PCB designs, symbols, footprints, components, code libraries). */
export const GROUPS: readonly MemberGroup[] = [
  { kind: 'drawing', type: 'drawing', label: 'app.projectGroupDrawing' },
  { kind: 'pointCloud', type: 'pointCloud', label: 'app.projectGroupPointCloud' },
  { kind: 'styleDrawing', type: 'drawing', label: 'app.projectGroupStyleDrawing' },
  { kind: 'pcbDesign', type: 'drawing', label: 'app.projectGroupPcbDesign' },
  { kind: 'pcbSymbol', type: 'drawing', label: 'app.projectGroupPcbSymbol' },
  { kind: 'pcbFootprint', type: 'drawing', label: 'app.projectGroupPcbFootprint' },
  { kind: 'component', type: 'component', label: 'app.projectGroupComponent' },
  { kind: 'codeLibrary', type: 'codeLibrary', label: 'app.projectGroupCodeLibrary' },
];

/** The members by kind, each group's members by name (a document that is gone last), and the groups that have none left out. */
export function groupMembers<T extends Pick<DocumentCard, 'member'>>(members: readonly T[]): { readonly group: MemberGroup; readonly members: readonly T[] }[] {
  const rows = (group: MemberGroup): T[] =>
    members
      .filter(({ member }) => member.type === group.type && (group.type !== 'drawing' ? true : member.kind === group.kind))
      .sort(({ member: a }, { member: b }) => Number(b.available) - Number(a.available) || (a.name ?? '').localeCompare(b.name ?? ''));
  return GROUPS.map((group) => ({ group, members: rows(group) })).filter((entry) => entry.members.length > 0);
}

/** The translation key of a link's state. */
export const linkStateLabel = (state: LinkState): string => `app.projectLink${state[0].toUpperCase()}${state.slice(1)}`;

/** The translation key of a link's kind. */
export const linkKindLabel = (kind: string): string => (kind === 'boardOutline' ? 'app.projectLinkBoardOutline' : 'app.projectLinkReference');

/** What Spark's pages call the members that have no editor of their own. */
const PAGES: Readonly<Record<Exclude<MemberType, 'drawing'>, string>> = { component: 'pcbcomponent', codeLibrary: 'codelibrary', pointCloud: 'pointcloud' };

/** The router commands that open a member: a drawing in the editor, the others on Spark's page. */
export function openCommands(member: Pick<ProjectMember, 'type' | 'id'>): string[] {
  return member.type === 'drawing' ? ['/d', member.id] : ['/po', PAGES[member.type], member.id];
}

/** Whether there is something to show in 3D: a design, a drawing or a point cloud. */
export const has3d = ({ members }: ProjectOverview): boolean => members.some(({ kind, available }) => available && (kind === 'pcbDesign' || kind === 'drawing' || kind === 'pointCloud'));

/** The router commands of a project's own edit page (its name and description). */
export const editCommands = (projectId: string): string[] => ['/po', 'project', projectId, 'edit'];

/** A project's key, from the route's id (`projects/{key}`, or the key alone). */
export function projectKeyOf(id: string | null): string | null {
  if (!id) return null;
  const key = id.slice(id.lastIndexOf('/') + 1);
  return key === '' ? null : key;
}

/** The kinds of document the Add picker offers, each a tab: its group, in the order of the page. */
export const PICKER_KINDS: readonly MemberGroup[] = GROUPS;

/** What "New …" makes inside the project. */
export type NewKind = 'drawing' | 'pcbDesign' | 'board' | 'enclosure' | 'component';

/** The body of `POST /api/mercator/projects/{key}/members` for these documents. */
export function addBody(documents: readonly { readonly type: MemberType; readonly id: string }[]): { add: { type: MemberType; id: string }[] } {
  return { add: documents.map((d) => ({ type: d.type, id: d.id })) };
}

/** The body of `POST /api/mercator/projects/{key}/members` that takes one document out. Nothing is deleted. */
export function removeBody(member: Pick<ProjectMember, 'type' | 'id'>): { remove: { type: MemberType; id: string }[] } {
  return { remove: [{ type: member.type, id: member.id }] };
}
