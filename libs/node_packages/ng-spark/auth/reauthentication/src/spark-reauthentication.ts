import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  ComponentRef,
  computed,
  createComponent,
  DestroyRef,
  EnvironmentInjector,
  inject,
  Injectable,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Color } from '@mintplayer/ng-bootstrap';
import { BsAlertComponent } from '@mintplayer/ng-bootstrap/alert';
import { BsButtonTypeDirective } from '@mintplayer/ng-bootstrap/button-type';
import { BsFormComponent, BsFormControlDirective } from '@mintplayer/ng-bootstrap/form';
import { BsModalComponent, BsModalFooterDirective, BsModalHeaderDirective } from '@mintplayer/ng-bootstrap/modal';
import { SparkAuthService } from '@mintplayer/ng-spark/auth/core';
import { passkeysSupported, SPARK_EXTERNAL_PROVIDERS, SparkReauthenticationState } from '@mintplayer/ng-spark/auth/models';
import { TranslateKeyPipe } from '@mintplayer/ng-spark/auth/pipes';

/**
 * Asks the signed-in user who they are, for what gives lasting access to the account
 * (`docs/sign_in_sessions_PRD.md` D14 to D17): with their password, a passkey, or by signing in again.
 *
 * `sparkAuthInterceptor` calls {@link prove} when the server answers `reauthentication_required`, and sends the request
 * again. The server decides; nothing here allows anything.
 *
 * The dialog mounts itself on `document.body`, so an application places nothing.
 */
@Injectable({ providedIn: 'root' })
export class SparkReauthenticationService {
  private readonly auth = inject(SparkAuthService);
  private readonly appRef = inject(ApplicationRef);
  private readonly injector = inject(EnvironmentInjector);
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly current = signal<SparkReauthenticationState | null>(null);
  private dialog: ComponentRef<SparkReauthenticationDialogComponent> | null = null;
  private asking: Promise<boolean> | null = null;
  private settle: ((proven: boolean) => void) | null = null;

  /** How the user can prove it, while the dialog is open. */
  readonly state = this.current.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.finish(false);
      this.dialog?.destroy();
      this.dialog = null;
    });
  }

  /**
   * Asks only when the last proof is too long ago. For what can't be sent again after a refusal, such as opening a
   * provider's window.
   */
  async ensure(): Promise<boolean> {
    if (!this.browser) return false;
    try {
      if ((await this.auth.reauthenticationState()).recent) return true;
    } catch {
      // Not known: the server refuses what needs it.
      return true;
    }
    return this.prove();
  }

  /** Opens the dialog. Everything that asks while it is open gets the same answer: false when the user cancels. */
  prove(): Promise<boolean> {
    if (!this.browser) return Promise.resolve(false);
    return this.asking ??= this.ask().finally(() => {
      this.asking = null;
    });
  }

  /** The dialog's answer. */
  finish(proven: boolean): void {
    const settle = this.settle;
    this.settle = null;
    this.current.set(null);
    settle?.(proven);
  }

  private async ask(): Promise<boolean> {
    let state: SparkReauthenticationState;
    try {
      state = await this.auth.reauthenticationState();
    } catch {
      return false;
    }
    this.mount();
    return new Promise<boolean>(resolve => {
      this.settle = resolve;
      this.current.set(state);
    });
  }

  private mount(): void {
    if (this.dialog) return;
    const ref = createComponent(SparkReauthenticationDialogComponent, { environmentInjector: this.injector });
    this.appRef.attachView(ref.hostView);
    this.document.body.appendChild(ref.location.nativeElement);
    this.dialog = ref;
  }
}

/** The dialog behind {@link SparkReauthenticationService}, which mounts it. */
@Component({
  selector: 'spark-reauthentication-dialog',
  imports: [
    ReactiveFormsModule, BsModalComponent, BsModalHeaderDirective, BsModalFooterDirective, BsAlertComponent,
    BsButtonTypeDirective, BsFormComponent, BsFormControlDirective, TranslateKeyPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <bs-modal [open]="state() !== null" (openChange)="!$event && cancel()">
      <ng-container *bsModalHeader>{{ 'auth.reauthenticateTitle' | t }}</ng-container>
      @if (state(); as s) {
        <p>{{ 'auth.reauthenticateDescription' | t }}</p>
        @if (errorKey()) {
          <bs-alert [color]="'danger'" class="mb-3 d-block spark-reauthenticate-error">{{ errorKey() | t }}</bs-alert>
        }
        @if (s.password) {
          <bs-form (submitted)="withPassword()">
            <div [formGroup]="form" class="mb-3">
              <label for="reauthenticatePassword" class="form-label">{{ 'auth.password' | t }}</label>
              <input type="password" id="reauthenticatePassword" formControlName="password" autocomplete="current-password" />
              <button type="submit" class="mt-2 spark-reauthenticate-password" [color]="colors.primary" [disabled]="busy()">{{ 'auth.reauthenticateConfirm' | t }}</button>
            </div>
          </bs-form>
        }
        <div class="d-flex flex-wrap gap-2">
          @if (s.passkey && passkeys) {
            <button type="button" class="spark-reauthenticate-passkey" [color]="colors.primary" [disabled]="busy()" (click)="withPasskey()">{{ 'auth.reauthenticatePasskey' | t }}</button>
          }
          @for (provider of providers(); track provider) {
            <button type="button" class="spark-reauthenticate-provider" [color]="colors.secondary" [disabled]="busy()" (click)="withProvider(provider)">
              {{ 'auth.reauthenticateProvider' | t }} {{ nameFor(provider) }}
            </button>
          }
        </div>
        @if (!s.password && !(s.passkey && passkeys) && !providers().length) {
          <p class="mb-0 spark-reauthenticate-nothing">{{ 'auth.reauthenticateNothing' | t }}</p>
        }
      }
      <ng-container *bsModalFooter>
        <button type="button" class="spark-reauthenticate-cancel" [color]="colors.secondary" (click)="cancel()">{{ 'auth.reauthenticateCancel' | t }}</button>
      </ng-container>
    </bs-modal>
  `,
})
export class SparkReauthenticationDialogComponent {
  private readonly auth = inject(SparkAuthService);
  private readonly service = inject(SparkReauthenticationService);
  private readonly presentations = inject(SPARK_EXTERNAL_PROVIDERS, { optional: true }) ?? [];

  protected readonly colors = Color;
  protected readonly passkeys = passkeysSupported();
  protected readonly state = this.service.state;
  /** Signing in again with a provider is the way of an account that has nothing quicker. */
  protected readonly providers = computed(() => {
    const state = this.state();
    return state && !state.password && !(state.passkey && this.passkeys) ? state.externalLogins : [];
  });

  readonly form = new FormGroup({ password: new FormControl('', { nonNullable: true }) });
  readonly busy = signal(false);
  readonly errorKey = signal('');

  protected nameFor(provider: string): string {
    return this.presentations.find(p => p.scheme.toLowerCase() === provider.toLowerCase())?.displayName ?? provider;
  }

  async withPassword(): Promise<void> {
    const password = this.form.controls.password.value;
    if (!password) return;
    await this.run(async () => {
      const result = await this.auth.reauthenticate(password);
      if (!result.success) this.errorKey.set(result.error === 'locked_out' ? 'auth.reauthenticateLockedOut' : 'auth.reauthenticatePasswordFailed');
      return result.success;
    });
  }

  async withPasskey(): Promise<void> {
    await this.run(async () => {
      const result = await this.auth.reauthenticateWithPasskey();
      // The user who closes the device's own window knows that they did.
      if (!result.success && result.error !== 'cancelled' && result.error !== 'no_credential')
        this.errorKey.set(result.error === 'locked_out' ? 'auth.reauthenticateLockedOut' : 'auth.reauthenticatePasskeyFailed');
      return result.success;
    });
  }

  async withProvider(provider: string): Promise<void> {
    await this.run(async () => {
      const before = this.auth.user()?.userName;
      const result = await this.auth.loginWithProvider(provider);
      if (!result.success) {
        if (result.error !== 'popup_closed') this.errorKey.set(`auth.externalLoginError.${result.error ?? 'no_login_info'}`);
        return false;
      }
      // That window can sign in as somebody else. What was asked for was asked by the user of before, so it isn't sent again.
      if (this.auth.user()?.userName !== before) {
        this.cancel();
        return false;
      }
      return true;
    });
  }

  protected cancel(): void {
    this.reset();
    this.service.finish(false);
  }

  private async run(prove: () => Promise<boolean>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.errorKey.set('');
    try {
      if (await prove()) {
        this.reset();
        this.service.finish(true);
      }
    } finally {
      this.busy.set(false);
    }
  }

  private reset(): void {
    this.form.reset();
    this.errorKey.set('');
  }
}
