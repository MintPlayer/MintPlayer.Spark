import { HttpClient } from '@angular/common/http';
import { Injectable, Injector, computed, effect, inject, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SPARK_AUTH_STATE, sparkSignedIn } from '@mintplayer/ng-spark';

/** What `POST /api/mercator/legal-notice` answers. */
export interface LegalNoticeDelivered {
  /** How many bell notifications were sent (0 or 1); they arrive in the bell over the live socket. */
  delivered: number;
}

/**
 * docs/mercator_leftovers_PRD.md D31: each time the app becomes signed in (it opens with a session, or right after a sign-in),
 * asks the server to announce a new version of the terms and the privacy policy in the notification bell. The server decides
 * everything: whether the account accepted this version already, and whether it was told. A failure is ignored: the next
 * sign-in or app opening asks again.
 *
 * It is the same shape as the merge-queue notices of the CodeCoverage app: Spark's bell shows what the server stores, and the
 * app only asks the server once the viewer is signed in.
 */
@Injectable({ providedIn: 'root' })
export class LegalNoticeService {
  private readonly http = inject(HttpClient);
  private readonly injector = inject(Injector);
  private readonly authState = inject(SPARK_AUTH_STATE, { optional: true });
  // A computed boolean, so a refreshed user object that stays signed in posts nothing.
  private readonly signedIn = computed(() => sparkSignedIn(this.authState?.()));
  private started = false;

  /** Follows the sign-in state: one request each time it turns signed in. Called once, at startup. */
  start(): void {
    if (this.started) return;
    this.started = true;
    effect(() => {
      if (this.signedIn()) untracked(() => void this.deliver());
    }, { injector: this.injector });
  }

  /** Asks for the notice; resolves how many were sent, or 0 when the request failed. */
  deliver(): Promise<number> {
    return firstValueFrom(this.http.post<LegalNoticeDelivered>('/api/mercator/legal-notice', {}))
      .then((result) => result.delivered, () => 0);
  }
}
