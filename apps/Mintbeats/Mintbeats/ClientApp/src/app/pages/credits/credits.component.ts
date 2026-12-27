import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { allCredits, INSTRUMENTS } from '@mintplayer/music-bank';
import { BsCardComponent, BsCardHeaderComponent } from '@mintplayer/ng-bootstrap/card';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { instrumentNames } from '../../files/instrument-names';

/**
 * The public credits page (D24): every sample set and library, generated from the bank's manifest, so that none can be missing. Nothing on it is
 * typed here.
 */
@Component({
  selector: 'app-credits',
  imports: [BsCardComponent, BsCardHeaderComponent, TranslateKeyPipe],
  templateUrl: './credits.component.html',
  styleUrl: './credits.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class CreditsComponent {
  private readonly language = inject(SparkLanguageService);
  private readonly names = instrumentNames();
  protected readonly libraries = allCredits().libraries;

  protected readonly sets = computed(() => {
    const language = this.language.language();
    return allCredits().sets.map((set) => {
      const users = INSTRUMENTS.filter((instrument) => instrument.sets.includes(set.id));
      return {
        ...set,
        instruments: users.map((i) => this.names()(i.id, language)),
        changes: [...new Set(users.flatMap((i) => i.changes))],
      };
    });
  });
}
