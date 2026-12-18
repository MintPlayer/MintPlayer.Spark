import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import {
  BsButtonBarComponent,
  BsButtonBarIconTemplateDirective,
  type ButtonBarButton,
  type ButtonBarChange,
  type ButtonBarCommand,
  type ButtonBarFold,
  type ButtonBarGroup,
  type ButtonBarMessages,
} from '@mintplayer/ng-bootstrap/button-bar';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import type { ToolBarButton, ToolBarGroup } from './tool-tree';

/** A node of the tree is the same group or button after any change; one the bar just added has none yet. */
const byNode = (item: ButtonBarGroup | ButtonBarButton): unknown => (item as ToolBarGroup | ToolBarButton).node?.id ?? item;

/**
 * A tool window's tools (§5.50): icons six to a line, each group on lines of its own under its name, which folds it, and variants of
 * one tool behind its button (command UI PRD D9, D10). The running one is pressed. Docked
 * above or below the drawing it is one row, and what doesn't fit stands under "More" (tool windows PRD D22). While the
 * user customizes the windows, its tools don't run: they are moved, removed and added, here and between all windows (D17).
 */
@Component({
  selector: 'app-tool-bar',
  imports: [BsButtonBarComponent, BsButtonBarIconTemplateDirective, SparkIconComponent],
  templateUrl: './tool-bar.component.html',
  styleUrl: './tool-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.row]': 'row()',
    '[class.customizing]': 'customizing()',
    // The viewer leaves the keys to it then: Delete would erase the selected shapes (D16).
    '[attr.data-own-keys]': "customizing() ? '' : null",
  },
})
export class ToolBarComponent {
  /** The window's title, which names the bar. */
  readonly name = input.required<string>();
  readonly groups = input.required<readonly ToolBarGroup[]>();
  /** Every tool there is, for "Add a tool". */
  readonly commands = input.required<readonly ButtonBarCommand[]>();
  readonly messages = input.required<Partial<ButtonBarMessages>>();
  readonly customizing = input(false);
  /** Whether Reset has anything to take back, so it asks first. */
  readonly changed = input(false);
  /** One row of icons, for a window docked above or below the drawing (§5.52); lines anywhere else. */
  readonly row = input(false);
  readonly chosen = output<string>();
  /** A press on a group's name, which folds it or opens it (command UI PRD D10). */
  readonly folded = output<ButtonBarFold>();
  readonly customized = output<ButtonBarChange>();
  readonly done = output<void>();

  protected readonly mode = computed(() => (this.customizing() ? 'customize' : 'use'));
  protected readonly byNode = byNode;
}
