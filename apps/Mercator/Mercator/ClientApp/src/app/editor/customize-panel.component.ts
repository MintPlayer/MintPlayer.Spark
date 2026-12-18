import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import type { KeyboardPresetId } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsRadioComponent } from '@mintplayer/ng-bootstrap/radio';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { KeymapService } from '../keymap/keymap.service';
import { TOOL_SETS, toolSetOf, type ToolNode, type ToolSetId } from './tool-presets';
import { ToolSetService } from './tool-set.service';
import {
  commandsIn,
  freeName,
  MAX_OWN_WINDOWS,
  MAX_TOOL_NAME,
  ownWindows,
  toolIcon,
  toolName,
  usedWindows,
  withNewWindow,
  withoutWindow,
  withWindowName,
} from './tool-tree';

/**
 * What customizing the tool windows needs that belongs to no single one (docs/mercator_tool_customization_PRD.md D18): the
 * tool set, every window with its name, and a new one. What stands in a window is changed in that window (D17).
 */
@Component({
  selector: 'app-customize-panel',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsRadioComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './customize-panel.component.html',
  styleUrl: './customize-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // As in a window's bar, the viewer leaves the keys to it (D16).
  host: { 'data-own-keys': '', '[class.row]': 'row()' },
})
export class CustomizePanelComponent {
  protected readonly tools = inject(ToolSetService);
  private readonly keymap = inject(KeymapService);
  private readonly lang = inject(SparkLanguageService);

  /** Whether it is docked above or below the drawing. */
  readonly row = input(false);
  /** The panes the dock shows. */
  readonly open = input.required<ReadonlySet<string>>();
  /** A window to show, or to hide. */
  readonly toggled = output<string>();
  /** A window to show in front: a window is taller while it is customized, and can cover another. */
  readonly shown = output<string>();
  readonly done = output<void>();

  protected readonly colors = Color;
  protected readonly sets = TOOL_SETS;
  protected readonly maxName = MAX_TOOL_NAME;
  /** The set, or Reset all, that waits for the answer: it takes the user's changes away (D20). */
  protected readonly asking = signal<{ readonly set: ToolSetId } | null>(null);
  /** The window whose removal waits for the answer. */
  protected readonly removing = signal<string | null>(null);
  protected readonly renaming = signal<string | null>(null);
  /** The keyboard preset of the set just chosen, while it is offered (D24). */
  protected readonly offered = signal<KeyboardPresetId | null>(null);
  private readonly nameField = viewChild<ElementRef<HTMLInputElement>>('nameField');

  protected readonly windows = computed(() => {
    this.lang.language();
    return usedWindows(this.tools.tree()).map((window) => ({ pane: window.id, name: toolName(window.data, this.t), icon: toolIcon(window), window }));
  });
  protected readonly full = computed(() => ownWindows(this.tools.tree()) >= MAX_OWN_WINDOWS);
  protected readonly fullText = computed(() => {
    this.lang.language();
    return this.t('app.toolsTooManyWindows').replace('{0}', String(MAX_OWN_WINDOWS));
  });

  constructor() {
    effect(() => {
      const field = this.nameField()?.nativeElement;
      field?.focus();
      field?.select();
    });
  }

  private readonly t = (key: string): string => this.lang.t(key);

  // ---- The tool set -----------------------------------------------------------------------------------------------

  protected choose(set: ToolSetId): void {
    if (set === this.tools.set()) this.asking.set(null);
    else if (this.tools.changed()) this.asking.set({ set });
    else void this.take(set);
  }

  protected askResetAll(): void {
    this.asking.set({ set: this.tools.set() });
  }

  protected confirm(): void {
    const asking = this.asking();
    this.asking.set(null);
    if (asking !== null) void this.take(asking.set);
  }

  private async take(set: ToolSetId): Promise<void> {
    const before = this.tools.set();
    this.removing.set(null);
    this.renaming.set(null);
    this.offered.set(null);
    await this.tools.choose(set);
    if (set !== 'all' && set !== before && this.keymap.canOffer(set)) this.offered.set(set);
  }

  protected answerOffer(take: boolean): void {
    const preset = this.offered();
    this.offered.set(null);
    // One that can't be saved changes nothing, and the keyboard page still has the choice.
    if (take && preset !== null) void this.keymap.save(preset, []).catch(() => undefined);
  }

  protected offerText(preset: KeyboardPresetId): string {
    return this.t('app.toolSetOfferKeys').replace('{0}', this.t(toolSetOf(preset).title));
  }

  // ---- The windows ------------------------------------------------------------------------------------------------

  protected newWindow(): void {
    if (this.full()) return;
    const tree = this.tools.tree();
    const made = withNewWindow(tree, freeName(tree, this.t('app.toolsMine'), this.t), this.t('app.toolsMineGroup'));
    this.tools.change(made.tree);
    this.renaming.set(made.pane);
  }

  protected rename(pane: string, name: string): void {
    // Enter takes the field away, which blurs it.
    if (this.renaming() !== pane) return;
    this.renaming.set(null);
    this.tools.change(withWindowName(this.tools.tree(), pane, name, this.t));
  }

  protected askRemove(window: ToolNode): void {
    if (commandsIn(window).length > 0) this.removing.set(window.id);
    else this.remove(window.id);
  }

  protected remove(pane: string): void {
    this.removing.set(null);
    this.tools.change(withoutWindow(this.tools.tree(), pane));
  }

  protected removeText(name: string): string {
    return this.t('app.toolsRemoveConfirm').replace('{0}', name);
  }
}
