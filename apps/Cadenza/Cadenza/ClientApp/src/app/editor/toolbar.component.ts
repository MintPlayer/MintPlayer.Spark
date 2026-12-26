import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsButtonGroupComponent } from '@mintplayer/ng-bootstrap/button-group';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SongStore } from '../song/song-store';
import { EditorService } from './editor.service';
import type { Pen } from './note-entry';

/** The pen: which note comes next, and the commands on what is selected. On a phone it lies under the thumb (docs/cadenza_PRD.md D13, D15). */
@Component({
  selector: 'app-toolbar',
  imports: [BsButtonGroupComponent, BsButtonTypeDirective, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './toolbar.component.html',
  styleUrl: './toolbar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToolbarComponent {
  protected readonly colors = Color;
  protected readonly editor = inject(EditorService);
  protected readonly store = inject(SongStore);

  /** Glyphs of the music font: the note values, longest first, with the key that chooses each. */
  protected readonly values = [
    { value: 1, glyph: '\uE1D2', text: 'app.value.1', key: '7' },
    { value: 2, glyph: '\uE1D3', text: 'app.value.2', key: '6' },
    { value: 4, glyph: '\uE1D5', text: 'app.value.4', key: '5' },
    { value: 8, glyph: '\uE1D7', text: 'app.value.8', key: '4' },
    { value: 16, glyph: '\uE1D9', text: 'app.value.16', key: '3' },
    { value: 32, glyph: '\uE1DB', text: 'app.value.32', key: '2' },
  ];
  protected readonly alters = [
    { alter: -1, glyph: '\uE260', text: 'app.alter.flat' },
    { alter: 0, glyph: '\uE261', text: 'app.alter.natural' },
    { alter: 1, glyph: '\uE262', text: 'app.alter.sharp' },
  ];

  protected readonly pen = this.editor.pen;
  protected readonly hasSelection = computed(() => this.editor.selection() !== null);
  protected readonly dots = computed(() => this.pen().dots);

  protected on(active: boolean): Color {
    return active ? Color.primary : Color.secondary;
  }

  protected toggle(name: 'triplet' | 'chord'): void {
    this.editor.setPen({ [name]: !this.pen()[name] } as Partial<Pen>);
  }

  protected dot(): void {
    this.editor.chooseDots(this.dots() === 1 ? 0 : 1);
  }
}
