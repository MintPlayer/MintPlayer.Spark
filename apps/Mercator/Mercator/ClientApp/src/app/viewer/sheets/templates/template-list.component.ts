import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsTableComponent } from '@mintplayer/ng-bootstrap/table';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import { plainTitle } from './plain-templates';
import { templatePicture, type TemplateListing } from './template-graft';

/** A template's identity in the list: its drawing and its name. */
export const templateId = (listing: Pick<TemplateListing, 'drawingKey' | 'name'>): string => `${listing.drawingKey}/${listing.name}`;

/**
 * The templates the user can make a sheet from (annotation PRD D24): the picture, the name, the paper and the drawing each is in. Their own
 * can be renamed and deleted (the question comes first); the starter's cannot.
 */
@Component({
  selector: 'app-template-list',
  // The list sits in the sheet dialog's own <bs-form>; the directive styles this template's input.
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormControlDirective, BsTableComponent, NgTemplateOutlet, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './template-list.component.html',
  styleUrl: './template-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TemplateListComponent {
  readonly listings = input.required<readonly TemplateListing[]>();
  /** The id of the chosen template (`templateId`). */
  readonly selected = input<string | null>(null);
  readonly disabled = input(false);
  readonly chosen = output<TemplateListing>();
  readonly renamed = output<{ listing: TemplateListing; to: string }>();
  readonly removed = output<TemplateListing>();

  protected readonly colors = Color;
  private readonly lang = inject(SparkLanguageService);
  /** The template whose name is being typed, with the text so far. */
  protected readonly renaming = signal<{ id: string; text: string } | null>(null);
  /** The template the user is asked about deleting. */
  protected readonly asking = signal<string | null>(null);

  protected readonly rows = computed(() =>
    this.listings().map((listing) => ({
      listing,
      id: templateId(listing),
      // Mercator's own plain templates have a constant name in the starter; the list shows it in the user's language (annotation PRD D24).
      title: listing.starter ? plainTitle(listing.name, (key) => this.lang.t(key)) : listing.name,
      picture: templatePicture(listing),
      sides: `${listing.paper === '' ? '' : `${listing.paper} `}(${Math.round(listing.size[0])} x ${Math.round(listing.size[1])} mm)`,
    })),
  );

  protected startRename(listing: TemplateListing): void {
    this.asking.set(null);
    this.renaming.set({ id: templateId(listing), text: listing.name });
  }

  protected finishRename(listing: TemplateListing): void {
    const own = this.renaming();
    this.renaming.set(null);
    const to = own?.text.trim() ?? '';
    if (to !== '' && to !== listing.name) this.renamed.emit({ listing, to });
  }

  protected ask(listing: TemplateListing): void {
    this.renaming.set(null);
    this.asking.set(templateId(listing));
  }

  protected confirm(listing: TemplateListing): void {
    this.asking.set(null);
    this.removed.emit(listing);
  }
}
