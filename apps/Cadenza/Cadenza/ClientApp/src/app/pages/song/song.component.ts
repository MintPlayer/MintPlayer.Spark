import { ChangeDetectionStrategy, Component } from '@angular/core';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkPoDetailComponent } from '@mintplayer/ng-spark/po-detail';

/**
 * A song's page: where the editor will come. Until then it says so, above Spark's own detail page of the song, which has
 * the song's data, its members and invitations, and the actions (invite, link to play, copy).
 */
@Component({
  selector: 'app-song',
  imports: [BsAlertComponent, SparkPoDetailComponent, TranslateKeyPipe],
  template: `
    <bs-alert color="info">{{ 'app.editorSoon' | t }}</bs-alert>
    <spark-po-detail />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class SongComponent {}
