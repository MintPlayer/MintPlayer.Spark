import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { ViewerCommand } from '../viewer/drawing-viewer.component';
import { modeDisabled, modePressed, type ToolState } from './tool-modes';
import { needsEditing } from './tool-windows';

export type { ToolState } from './tool-modes';

/**
 * A tool window's tools (§5.50): a grid of icons, each named with its aliases in its tooltip, the running one pressed.
 * A tool that edits waits for the lease (§5.36); every tool waits for the drawing.
 */
@Component({
  selector: 'app-tool-palette',
  imports: [SparkIconComponent, TranslateKeyPipe],
  templateUrl: './tool-palette.component.html',
  styleUrl: './tool-palette.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.row]': 'row()' },
})
export class ToolPaletteComponent {
  /** The window's tools in groups, a rule between two of them. */
  readonly groups = input.required<readonly (readonly ViewerCommand[])[]>();
  readonly state = input<ToolState | undefined>(undefined);
  /** One row of icons, for a window docked above or below the drawing (§5.52); a grid anywhere else. */
  readonly row = input(false);
  readonly chosen = output<string>();

  protected enabled(tool: ViewerCommand): boolean {
    const state = this.state();
    return state !== undefined && state.ready && (state.editing || !needsEditing(tool)) && !modeDisabled(tool.id, state);
  }

  /** The running tool, the armed pointer tool or a mode that is on (lasso PRD D12). */
  protected pressed(tool: ViewerCommand): boolean {
    const state = this.state();
    return state !== undefined && modePressed(tool.id, state);
  }
}
