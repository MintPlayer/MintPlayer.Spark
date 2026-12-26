import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';

/** Undo and redo, for the tools of every view. */
@Component({
  selector: 'app-undo-buttons',
  imports: [BsButtonGroupComponent, BsButtonTypeDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './undo-buttons.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UndoButtonsComponent {
  protected readonly colors = Color;
  protected readonly editor = inject(EditorService);
  protected readonly store = inject(SongStore);
}
