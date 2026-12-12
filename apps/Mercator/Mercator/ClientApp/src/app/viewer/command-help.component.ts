import { ChangeDetectionStrategy, Component, model } from '@angular/core';
import { BsModalComponent, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';

/** A row of the help: what is typed (as typed, not translated), and what it does. */
interface HelpRow {
  readonly input: string;
  readonly key: string;
}

/** What the command line takes (§5.34, D30), in the order a newcomer needs it. */
const ROWS: readonly HelpRow[] = [
  { input: 'L, LINE', key: 'app.commandHelpRun' },
  { input: '↓ ↑ Tab', key: 'app.commandHelpSuggestions' },
  { input: 'Enter', key: 'app.commandHelpRepeat' },
  { input: 'Esc', key: 'app.commandHelpEscape' },
  { input: 'U, C', key: 'app.commandHelpOption' },
  { input: 'x,y', key: 'app.commandHelpAbsolute' },
  { input: '12,5;3,25', key: 'app.commandHelpSemicolon' },
  { input: '@dx,dy', key: 'app.commandHelpRelative' },
  { input: '@d<a', key: 'app.commandHelpPolar' },
  { input: 'd', key: 'app.commandHelpDistance' },
  { input: '/3', key: 'app.commandHelpDivide' },
];

/**
 * How the command line works (§5.54), behind its (i) button: a dialog rather than a tooltip, which a phone, having no
 * hover, could not open.
 */
@Component({
  selector: 'app-command-help',
  imports: [BsModalComponent, BsModalHeaderDirective, BsTableComponent, TranslateKeyPipe],
  templateUrl: './command-help.component.html',
  styleUrl: './command-help.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandHelpComponent {
  readonly open = model(false);
  protected readonly rows = ROWS;
}
