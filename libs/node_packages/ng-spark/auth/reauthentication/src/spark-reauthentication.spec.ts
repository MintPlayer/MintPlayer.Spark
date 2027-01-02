import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SparkAuthService, SparkAuthTranslationService } from '@mintplayer/ng-spark/auth/core';
import { SparkReauthenticationDialogComponent, SparkReauthenticationService } from './spark-reauthentication';

const needed = { recent: false, password: true, passkey: false, externalLogins: [] as string[] };
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function configure(auth: Record<string, unknown>) {
  TestBed.configureTestingModule({
    providers: [
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      provideNoopAnimations(),
      { provide: SparkAuthService, useValue: { user: () => ({ userName: 'ann' }), ...auth } },
      { provide: SparkAuthTranslationService, useValue: { t: (key: string) => key } },
    ],
  });
  return TestBed.inject(SparkReauthenticationService);
}

/** A dialog of the test's own beside the mounted one: both follow the same service. */
const dialog = () => TestBed.createComponent(SparkReauthenticationDialogComponent).componentInstance;

describe('SparkReauthenticationService', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('asks nothing when the last proof is recent', async () => {
    const service = configure({ reauthenticationState: vi.fn().mockResolvedValue({ ...needed, recent: true }) });
    expect(await service.ensure()).toBe(true);
    expect(service.state()).toBeNull();
  });

  it('is proven by the password, for everything that asked meanwhile', async () => {
    const reauthenticate = vi.fn()
      .mockResolvedValueOnce({ success: false, error: 'reauthentication_failed' })
      .mockResolvedValueOnce({ success: true });
    const service = configure({ reauthenticationState: vi.fn().mockResolvedValue(needed), reauthenticate });
    const both = Promise.all([service.prove(), service.prove()]);
    await flush();

    const component = dialog();
    component.form.setValue({ password: 'wrong' });
    await component.withPassword();
    expect(component.errorKey()).toBe('auth.reauthenticatePasswordFailed');
    expect(service.state()).not.toBeNull();

    component.form.setValue({ password: 'right' });
    await component.withPassword();
    expect(await both).toEqual([true, true]);
    expect(service.state()).toBeNull();
    expect(component.form.value.password).toBe('');
  });

  it('is not proven when the user cancels', async () => {
    const service = configure({ reauthenticationState: vi.fn().mockResolvedValue(needed) });
    const asked = service.prove();
    await flush();
    service.finish(false);
    expect(await asked).toBe(false);
  });

  it('is not proven by a sign-in as somebody else', async () => {
    const user = signal({ userName: 'ann' });
    const loginWithProvider = vi.fn(async () => {
      user.set({ userName: 'bob' });
      return { success: true };
    });
    const service = configure({
      user, loginWithProvider,
      reauthenticationState: vi.fn().mockResolvedValue({ ...needed, password: false, externalLogins: ['GitHub'] }),
    });
    const asked = service.prove();
    await flush();
    await dialog().withProvider('GitHub');
    expect(await asked).toBe(false);
  });
});
