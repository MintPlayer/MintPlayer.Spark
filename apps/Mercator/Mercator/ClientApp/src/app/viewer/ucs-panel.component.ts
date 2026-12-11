import { ChangeDetectionStrategy, Component, computed, input, model, output, signal } from '@angular/core';
import type { NamedUcs } from '@mintplayer/mercator-cad';
import { formatAngle, type AngleUnit, type Ucs } from '@mintplayer/mercator-core';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsToggleButtonComponent } from '@mintplayer/ng-bootstrap/checkbox';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsOffcanvasComponent, BsOffcanvasHeaderDirective } from '@mintplayer/ng-bootstrap/offcanvas';
import { SparkIconComponent } from '@mintplayer/ng-spark/icon';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/pipes';
import type { UcsRefusal } from './worker/ucs-protocol';

/**
 * The Coordinate systems panel (styles PRD D37): the drawing's named systems, to activate, rename and delete, and Plan view,
 * which turns the view so that the active system's X axis runs along the screen. The viewer holds the systems; the panel
 * only asks.
 */
@Component({
  selector: 'app-ucs-panel',
  imports: [BsAlertComponent, BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, BsOffcanvasComponent, BsOffcanvasHeaderDirective, BsToggleButtonComponent, SparkIconComponent, TranslateKeyPipe],
  templateUrl: './ucs-panel.component.html',
  styleUrl: './ucs-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UcsPanelComponent {
  readonly open = model(false);
  readonly systems = input.required<readonly NamedUcs[]>();
  readonly active = input.required<Ucs>();
  /** Whether a change of the system turns the view with it. */
  readonly planFollows = input(false);
  /** Whether this tab may change the drawing's systems. */
  readonly editable = input(true);
  /** The user's angle unit (#804 D24), for each system's angle. */
  readonly angleUnit = input<AngleUnit | 'dms'>('gon');
  /** Renames a system: the refusal its name earns, or null. */
  readonly rename = input.required<(handle: string, name: string) => Promise<UcsRefusal | null>>();
  readonly activated = output<string>();
  readonly world = output<void>();
  readonly deleted = output<string>();
  readonly plan = output<void>();
  readonly planFollowsChange = output<boolean>();

  protected readonly colors = Color;
  /** The system being renamed, and the refusal its last name earned. */
  protected readonly renaming = signal<string | null>(null);
  protected readonly refused = signal<UcsRefusal | null>(null);
  protected readonly worldActive = computed(() => this.active().name === null && this.active().origin[0] === 0 && this.active().origin[1] === 0 && this.active().angle === 0);

  protected isActive(system: NamedUcs): boolean {
    return this.active().name !== null && this.active().name!.toUpperCase() === system.name.toUpperCase();
  }

  /** The angle the system's X axis stands at from the world's, in the user's angle unit with its sign, for the row's note. */
  protected angleOf(system: NamedUcs): string {
    return formatAngle(system.angle, this.angleUnit(), 2);
  }

  protected start(handle: string): void {
    this.refused.set(null);
    this.renaming.set(handle);
  }

  protected async commit(handle: string, name: string): Promise<void> {
    const refused = await this.rename()(handle, name.trim());
    this.refused.set(refused);
    if (refused === null) this.renaming.set(null);
  }
}
