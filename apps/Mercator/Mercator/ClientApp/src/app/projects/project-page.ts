// The pure half of the project page (docs/mercator_pcb_PRD.md D21, §5.8 J3): what the server's overview says, grouped and named for
// the page. The server reads only metadata (D32): names, kinds, modified times and the links a drawing holds.

/** What a member is: a drawing of any kind, a PCB component or a code library. */
export type MemberType = 'drawing' | 'component' | 'codeLibrary';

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
  readonly sourceModified: string;
  readonly currentModified: string | null;
  readonly frozen: boolean;
  readonly updatesWaiting: boolean;
  readonly conflicts: number;
  readonly state: LinkState;
}

/** The overview of a project. */
export interface ProjectOverview {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string | null;
  readonly members: readonly ProjectMember[];
  readonly links: readonly ProjectLink[];
}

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

/** The groups in the order the page shows them (the PRD's: drawings, style drawings, PCB designs, symbols, footprints, components, code libraries). */
export const GROUPS: readonly MemberGroup[] = [
  { kind: 'drawing', type: 'drawing', label: 'app.projectGroupDrawing' },
  { kind: 'styleDrawing', type: 'drawing', label: 'app.projectGroupStyleDrawing' },
  { kind: 'pcbDesign', type: 'drawing', label: 'app.projectGroupPcbDesign' },
  { kind: 'pcbSymbol', type: 'drawing', label: 'app.projectGroupPcbSymbol' },
  { kind: 'pcbFootprint', type: 'drawing', label: 'app.projectGroupPcbFootprint' },
  { kind: 'component', type: 'component', label: 'app.projectGroupComponent' },
  { kind: 'codeLibrary', type: 'codeLibrary', label: 'app.projectGroupCodeLibrary' },
];

/** The members by kind, each group's members by name (a document that is gone last), and the groups that have none left out. */
export function groupMembers(members: readonly ProjectMember[]): { readonly group: MemberGroup; readonly members: readonly ProjectMember[] }[] {
  const rows = (group: MemberGroup): ProjectMember[] =>
    members
      .filter((m) => m.type === group.type && (group.type !== 'drawing' ? true : m.kind === group.kind))
      .sort((a, b) => Number(b.available) - Number(a.available) || (a.name ?? '').localeCompare(b.name ?? ''));
  return GROUPS.map((group) => ({ group, members: rows(group) })).filter((entry) => entry.members.length > 0);
}

/** The translation key of a link's state. */
export const linkStateLabel = (state: LinkState): string => `app.projectLink${state[0].toUpperCase()}${state.slice(1)}`;

/** The translation key of a link's kind. */
export const linkKindLabel = (kind: string): string => (kind === 'boardOutline' ? 'app.projectLinkBoardOutline' : 'app.projectLinkReference');

/** The router commands that open a member: a drawing in the editor, a component or a code library on Spark's page. */
export function openCommands(member: ProjectMember): string[] {
  if (member.type === 'drawing') return ['/d', member.id];
  return ['/po', member.type === 'component' ? 'PcbComponent' : 'CodeLibrary', member.id];
}

/** The router commands of a project's own edit page (its name and description). */
export const editCommands = (projectId: string): string[] => ['/po', 'Project', projectId, 'edit'];

/** A project's key, from the route's id (`projects/{key}`, or the key alone). */
export function projectKeyOf(id: string | null): string | null {
  if (!id) return null;
  const key = id.slice(id.lastIndexOf('/') + 1);
  return key === '' ? null : key;
}

/** The kinds of document the Add picker offers, each a tab: its group, in the order of the page. */
export const PICKER_KINDS: readonly MemberGroup[] = GROUPS;

/** What "New …" makes inside the project. */
export type NewKind = 'drawing' | 'pcbDesign' | 'component';

/** The body of `POST /api/mercator/projects/{key}/members` for these documents. */
export function addBody(documents: readonly { readonly type: MemberType; readonly id: string }[]): { add: { type: MemberType; id: string }[] } {
  return { add: documents.map((d) => ({ type: d.type, id: d.id })) };
}

/** The body of `POST /api/mercator/projects/{key}/members` that takes one document out. Nothing is deleted. */
export function removeBody(member: Pick<ProjectMember, 'type' | 'id'>): { remove: { type: MemberType; id: string }[] } {
  return { remove: [{ type: member.type, id: member.id }] };
}
