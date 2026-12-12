import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  diffOf,
  draftOf,
  formatBinding,
  label,
  ownersOf,
  parseBinding,
  refusal,
  rowChanged,
  strokeOf,
  unknownChanges,
  withBinding,
  withoutBinding,
  withRowReset,
  type BindingKind,
  type Change,
  type Draft,
} from '@mintplayer/keymap';
import { GESTURE_COMMANDS, gestureTargetOf, KEYMAP_RULES, resolveKeymap, type CommandGroup, type KeyboardPresetId } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsBadgeComponent } from '@mintplayer/ng-bootstrap/badge';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { sanitizeReturnUrl } from '@mintplayer/ng-spark/auth/models';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { ToolSetService } from '../../editor/tool-set.service';
import { KeymapService } from '../../keymap/keymap.service';
import { VIEWER_COMMANDS } from '../../viewer/viewer-commands';

/** The registry's groups, in the order the page lists them (PRD §4.7). */
const GROUPS: readonly CommandGroup[] = ['draw', 'modify', 'survey', 'annotate', 'measure', 'view', 'edit'];

const IDS: readonly string[] = VIEWER_COMMANDS.map((command) => command.id);
const NAMES: ReadonlyMap<string, string> = new Map(VIEWER_COMMANDS.map((command) => [command.id, command.name]));

/** What a recorder, the alias field or the gesture pad has proposed for a row, until it is taken or dropped. */
interface Proposal {
  readonly value: string;
  readonly label: string;
  /** A translation key: why it cannot be bound. */
  readonly problem: string | null;
  /** The commands that hold it already (D18). */
  readonly owners: readonly string[];
}

interface Chip {
  readonly value: string;
  readonly label: string;
}

interface RowView {
  readonly command: string;
  readonly name: string;
  readonly changed: boolean;
  readonly keys: readonly Chip[];
  readonly aliases: readonly Chip[];
  readonly gestures: readonly Chip[];
  readonly gestureCapable: boolean;
}

interface GroupView {
  readonly group: CommandGroup;
  readonly title: string;
  readonly rows: readonly RowView[];
}

/** Lower case without accents: how the search compares. */
const folded = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .trim();

/** A set of changes, order aside, as one string: whether two saves would be the same. */
const changesKey = (changes: readonly Change[]): string =>
  JSON.stringify(
    changes
      .map((c) => `${c.command}|${c.kind}|${c.op}|${c.value}`)
      .sort(),
  );

/**
 * The keyboard shortcuts of the signed-in user (PRD §4.7, D12, D26): the preset in use, and for each command its keys,
 * typed aliases and double-click gestures, each recorded, checked against the others and saved as a diff over the preset.
 */
@Component({
  selector: 'app-shortcuts',
  imports: [
    BsAlertComponent,
    BsBadgeComponent,
    BsButtonTypeDirective,
    BsFormComponent,
    BsFormControlDirective,
    BsTableComponent,
    RouterLink,
    SparkIconComponent,
    TranslateKeyPipe,
  ],
  templateUrl: './shortcuts.component.html',
  styleUrl: './shortcuts.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ShortcutsComponent {
  private readonly service = inject(KeymapService);
  private readonly tools = inject(ToolSetService);
  private readonly lang = inject(SparkLanguageService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly colors = Color;
  private readonly platform = this.service.platform;

  /** Where "Back to the drawing" goes: a local path, as Spark's sign-in pages require, or the home page. */
  protected readonly back = computed(() => this.router.parseUrl(sanitizeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), '/')));

  /** Whether the stored shortcuts are there. Until they are, nothing is saved over them (tool windows PRD D15). */
  protected readonly loading = this.service.status;
  protected readonly preset = signal<KeyboardPresetId>(this.service.settings().preset);
  protected readonly draft = signal<Draft>({});
  protected readonly search = signal('');
  /** The preset a Reset waits for the answer on. */
  protected readonly resetting = signal<KeyboardPresetId | null>(null);
  protected readonly status = signal<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  /** The tool set of the preset just chosen, while it is offered (tool windows PRD D24). */
  protected readonly offered = signal<KeyboardPresetId | null>(null);
  /** The row and kind being added to, and what was proposed for it. */
  protected readonly adding = signal<{ readonly command: string; readonly kind: BindingKind } | null>(null);
  protected readonly proposal = signal<Proposal | null>(null);
  private readonly capture = viewChild<ElementRef<HTMLElement>>('capture');

  /** The preset's own bindings: what a row is compared with. */
  private readonly base = computed(() =>
    draftOf(
      resolveKeymap({ commands: VIEWER_COMMANDS.map(({ id, aliases }) => ({ id, aliases })), preset: this.preset(), platform: this.platform }),
      IDS,
    ),
  );
  /** The stored changes of ids this client does not know: a save sends them back. */
  private readonly unknown = computed(() => unknownChanges(this.service.settings().changes, IDS));
  private readonly pending = computed<Change[]>(() => [...this.unknown(), ...diffOf(this.draft(), this.base())]);
  protected readonly dirty = computed(() => changesKey(this.pending()) !== changesKey(this.service.settings().changes));

  protected readonly groups = computed<GroupView[]>(() => {
    // The default's rows would pass for the user's own.
    if (this.loading() === 'failed') return [];
    const language = this.lang.language();
    const query = folded(this.search());
    const draft = this.draft();
    const base = this.base();
    const chip = (kind: BindingKind) => (value: string): Chip => ({ value, label: label({ kind, value }, this.platform, language) });
    const rows = VIEWER_COMMANDS.map((command): RowView => {
      const own = draft[command.id] ?? { keys: [], aliases: [], gestures: [] };
      return {
        command: command.id,
        name: command.name,
        changed: rowChanged(draft, base, command.id),
        keys: own.keys.map(chip('key')),
        aliases: own.aliases.map(chip('alias')),
        gestures: own.gestures.map(chip('gesture')),
        gestureCapable: GESTURE_COMMANDS.has(command.id) || own.gestures.length > 0,
      };
    }).filter(
      (row) =>
        query === '' ||
        [this.lang.t(row.name), row.command, ...row.keys.flatMap((k) => [k.label, k.value]), ...row.aliases.map((a) => a.value), ...row.gestures.map((g) => g.label)].some(
          (text) => folded(text).includes(query),
        ),
    );
    return GROUPS.map((group) => ({
      group,
      title: `app.shortcutsGroup${group.charAt(0).toUpperCase()}${group.slice(1)}`,
      rows: rows.filter((row) => VIEWER_COMMANDS.find((c) => c.id === row.command)?.group === group),
    })).filter((group) => group.rows.length > 0);
  });

  constructor() {
    // The stored settings (loaded, saved here or in another tab) become the working copy.
    effect(() => {
      this.service.settings();
      this.service.keymap();
      untracked(() => this.takeStored());
    });
    // A recorder, the alias field or the pad takes the focus when it opens.
    effect(() => this.capture()?.nativeElement.focus());
  }

  private takeStored(): void {
    this.preset.set(this.service.settings().preset);
    this.draft.set(draftOf(this.service.keymap(), IDS));
  }

  protected retry(): void {
    void this.service.reload();
  }

  protected presetName = (id: KeyboardPresetId): string => (id === 'autocad' ? 'app.shortcutsPresetAutocad' : 'app.shortcutsPresetPythagoras');

  protected nameOf(id: string): string {
    const key = NAMES.get(id);
    return key === undefined ? id : this.lang.t(key);
  }

  protected ownerNames(owners: readonly string[]): string {
    return owners.map((id) => this.nameOf(id)).join(', ');
  }

  protected usedBy(owners: readonly string[]): string {
    return this.lang.t('app.shortcutsUsedBy').replace('{0}', this.ownerNames(owners));
  }

  // ---- Presets ----------------------------------------------------------------------------------------------------

  protected askReset(preset: KeyboardPresetId): void {
    this.cancelAdding();
    this.offered.set(null);
    this.resetting.set(preset);
  }

  protected async confirmReset(): Promise<void> {
    const preset = this.resetting();
    if (preset === null) return;
    this.resetting.set(null);
    const before = this.service.settings().preset;
    if (!(await this.store(preset, []))) return;
    // What was only in the working copy goes too.
    this.takeStored();
    if (preset !== before && this.tools.canOffer(preset)) this.offered.set(preset);
  }

  /** The answer to the offer of the tool set with the preset's name (tool windows PRD D24). */
  protected answerOffer(take: boolean): void {
    const set = this.offered();
    this.offered.set(null);
    if (take && set !== null) void this.tools.choose(set);
  }

  protected offerText(preset: KeyboardPresetId): string {
    return this.lang.t('app.toolSetOfferTools').replace('{0}', this.lang.t(this.presetName(preset)));
  }

  protected resetRow(command: string): void {
    this.draft.update((draft) => withRowReset(draft, this.base(), command));
    this.status.set('idle');
  }

  // ---- Saving -----------------------------------------------------------------------------------------------------

  protected async save(): Promise<void> {
    await this.store(this.preset(), this.pending());
  }

  private async store(preset: KeyboardPresetId, changes: readonly Change[]): Promise<boolean> {
    this.status.set('saving');
    try {
      await this.service.save(preset, changes);
      this.status.set('saved');
      return true;
    } catch {
      this.status.set('failed');
      return false;
    }
  }

  // ---- Adding a binding -------------------------------------------------------------------------------------------

  protected startAdding(command: string, kind: BindingKind): void {
    this.proposal.set(null);
    this.adding.set({ command, kind });
  }

  protected isAdding(command: string, kind: BindingKind): boolean {
    const adding = this.adding();
    return adding?.command === command && adding.kind === kind;
  }

  protected cancelAdding(): void {
    this.adding.set(null);
    this.proposal.set(null);
  }

  protected remove(command: string, kind: BindingKind, value: string): void {
    this.draft.update((draft) => withoutBinding(draft, command, kind, value));
    this.status.set('idle');
  }

  /** A key was pressed in the recorder: Escape cancels, Backspace clears, anything else is proposed (PRD §4.7). */
  protected record(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      this.cancelAdding();
      return;
    }
    if (event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      this.proposal.set(null);
      return;
    }
    const stroke = strokeOf(event, this.platform);
    if (stroke !== null) this.propose(formatBinding(stroke));
  }

  /** A double click on the pad, with the modifiers held. */
  protected recordGesture(event: MouseEvent): void {
    event.preventDefault();
    const mod = this.platform === 'mac' ? event.metaKey : event.ctrlKey;
    this.propose(formatBinding({ mod, shift: event.shiftKey, alt: event.altKey, key: 'doubleclick' }));
  }

  protected proposeAlias(text: string): void {
    this.propose(text.trim().toUpperCase());
  }

  private propose(value: string): void {
    const adding = this.adding();
    if (adding === null) return;
    const shown = label({ kind: adding.kind, value }, this.platform, this.lang.language());
    const reason = refusal({ kind: adding.kind, value }, this.platform);
    if (reason !== null) {
      this.proposal.set({ value, label: shown, problem: this.problemKey(reason), owners: [] });
      return;
    }
    const parsed = parseBinding(adding.kind, value);
    if (!parsed.ok) {
      this.proposal.set({ value, label: shown, problem: 'app.shortcutsRefusedInvalid', owners: [] });
      return;
    }
    const owners = ownersOf(this.draft(), IDS, adding.command, adding.kind, parsed.value, KEYMAP_RULES);
    if (owners.length === 0) {
      this.take(adding.command, adding.kind, parsed.value);
      return;
    }
    this.proposal.set({ value: parsed.value, label: shown, problem: null, owners });
  }

  /** Replace: the key or gesture leaves the commands that held it and joins the row (D18). Aliases are refused instead. */
  protected replace(): void {
    const adding = this.adding();
    const proposal = this.proposal();
    if (adding === null || proposal === null || adding.kind === 'alias') return;
    let draft = this.draft();
    for (const owner of proposal.owners) draft = withoutBinding(draft, owner, adding.kind, proposal.value);
    this.draft.set(draft);
    this.take(adding.command, adding.kind, proposal.value);
  }

  private take(command: string, kind: BindingKind, value: string): void {
    this.draft.update((draft) => withBinding(draft, command, kind, value));
    this.status.set('idle');
    this.cancelAdding();
  }

  private problemKey(reason: string): string {
    if (reason.startsWith('The browser')) return 'app.shortcutsRefusedBrowser';
    if (reason.startsWith('macOS')) return 'app.shortcutsRefusedMac';
    return 'app.shortcutsRefusedInvalid';
  }

  protected gestureTarget(command: string): string {
    return gestureTargetOf(command) === 'nothing' ? 'app.shortcutsGestureNothing' : 'app.shortcutsGestureShape';
  }

}
