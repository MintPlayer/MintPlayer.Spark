import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SparkLanguageService, SparkService } from '@mintplayer/ng-spark/services';
import { SPARK_DETAIL_ACTIONS, SPARK_DETAIL_PANELS, SparkDetailContext } from '@mintplayer/ng-spark/panels';
import { SparkModerationService } from './spark-moderation.service';
import { SparkVoteComponent, describeModerationError } from './spark-vote.component';
import { SparkFlagButtonComponent } from './spark-flag-button.component';
import { SparkModeratorPanelComponent } from './spark-moderator-panel.component';
import { provideSpark } from '@mintplayer/ng-spark';
import { withModeration, sparkModerationRenderers, sparkModerationRoutes } from './provide-spark-moderation';
import { SparkReviewQueueComponent } from './spark-review-queue.component';
import { SparkReputationBadgeComponent } from './spark-reputation-badge.component';
import { SparkReviewQueueLinkComponent } from './spark-review-queue-link.component';
import { SparkReportDialogComponent } from './spark-report-dialog.component';
import { SparkRemovalNoticeComponent } from './spark-removal-notice.component';

function detailContext(overrides: Partial<SparkDetailContext> = {}): SparkDetailContext {
  return {
    type: 'question',
    id: 'questions/1',
    item: { id: 'questions/1', objectTypeId: 'question', name: 'Question', attributes: [] } as any,
    entityType: { id: 't', name: 'Question' } as any,
    permissions: null,
    deleted: null,
    reload: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('moderation entry point (#460)', () => {
  let spark: { postEnvelope: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    spark = { postEnvelope: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SparkService, useValue: spark },
        { provide: SparkLanguageService, useValue: { t: (k: string) => k } },
        provideSpark(withModeration()),
      ],
    });
  });

  it('registers Flag as a detail action, the moderator panel, the vote renderer and the review route', () => {
    expect(TestBed.inject(SPARK_DETAIL_ACTIONS).map(a => a.component)).toEqual([SparkFlagButtonComponent]);
    expect(TestBed.inject(SPARK_DETAIL_PANELS).map(p => p.component)).toEqual([SparkModeratorPanelComponent]);
    expect(sparkModerationRenderers).toEqual([{ name: 'spark-vote', detailComponent: SparkVoteComponent, columnComponent: SparkVoteComponent }]);
    expect(sparkModerationRoutes()).toEqual([{ path: 'moderation/review', component: SparkReviewQueueComponent }]);
  });

  it('batches vote states asked for in the same macrotask into one request per type', async () => {
    spark.postEnvelope.mockResolvedValue([
      { id: 'questions/1', score: 3, up: 3, down: 0, myVote: 1, locked: false },
      { id: 'questions/2', score: -1, up: 0, down: 1, myVote: 0, locked: false },
    ]);
    const service = TestBed.inject(SparkModerationService);

    const [one, two, hidden] = await Promise.all([
      service.voteState('question', 'questions/1'),
      service.voteState('question', 'questions/2'),
      service.voteState('question', 'questions/hidden'),
    ]);

    expect(spark.postEnvelope).toHaveBeenCalledTimes(1);
    expect(spark.postEnvelope).toHaveBeenCalledWith('/moderation/votes', { objectTypeId: 'question', ids: ['questions/1', 'questions/2', 'questions/hidden'] });
    expect(one?.score).toBe(3);
    expect(two?.myVote).toBe(0);
    expect(hidden).toBeNull();
  });

  it('the vote widget votes, and clicking the active arrow withdraws', async () => {
    spark.postEnvelope.mockImplementation((path: string, body: any) => Promise.resolve(path === '/moderation/votes'
      ? [{ id: 'questions/1', score: 0, up: 0, down: 0, myVote: 0, locked: false }]
      : { id: 'questions/1', score: body.direction, up: body.direction > 0 ? 1 : 0, down: 0, myVote: body.direction, locked: false }));
    const fixture = TestBed.createComponent(SparkVoteComponent);
    fixture.componentRef.setInput('item', { id: 'questions/1', objectTypeId: 'question' });
    fixture.detectChanges();
    await flush();
    await flush();
    fixture.detectChanges();

    const up = fixture.nativeElement.querySelector('.spark-vote-up') as HTMLButtonElement;
    up.click();
    await flush();
    fixture.detectChanges();
    expect(spark.postEnvelope).toHaveBeenLastCalledWith('/moderation/vote', { objectTypeId: 'question', id: 'questions/1', direction: 1 });
    expect(fixture.nativeElement.querySelector('.spark-vote-score').textContent.trim()).toBe('1');

    (fixture.nativeElement.querySelector('.spark-vote-up') as HTMLButtonElement).click();
    await flush();
    expect(spark.postEnvelope).toHaveBeenLastCalledWith('/moderation/vote', { objectTypeId: 'question', id: 'questions/1', direction: 0 });
  });

  it('a grid cell takes the type from rendererOptions', async () => {
    spark.postEnvelope.mockResolvedValue([{ id: 'questions/9', score: 5, up: 5, down: 0, myVote: 0, locked: false }]);
    const fixture = TestBed.createComponent(SparkVoteComponent);
    fixture.componentRef.setInput('item', { id: 'questions/9', values: [] });
    fixture.componentRef.setInput('options', { type: 'question' });
    fixture.detectChanges();
    await flush();
    await flush();
    expect(spark.postEnvelope).toHaveBeenCalledWith('/moderation/votes', { objectTypeId: 'question', ids: ['questions/9'] });
  });

  it('flags with the reason the user typed', async () => {
    spark.postEnvelope.mockResolvedValue(undefined);
    vi.spyOn(globalThis, 'prompt').mockReturnValue('spam');
    const fixture = TestBed.createComponent(SparkFlagButtonComponent);
    fixture.componentRef.setInput('context', detailContext());
    fixture.detectChanges();

    await fixture.componentInstance.flag();
    fixture.detectChanges();

    expect(spark.postEnvelope).toHaveBeenCalledWith('/moderation/flag', { objectTypeId: 'question', id: 'questions/1', reason: 'spam' });
    expect(fixture.nativeElement.querySelector('.spark-flag-done')).not.toBeNull();
  });

  it('the moderator panel stays hidden for a caller without moderator rights and shows Unlock on a locked post', async () => {
    spark.postEnvelope.mockResolvedValueOnce({ id: 'questions/1', locked: true, canLock: false, canReview: false, canSuspend: false, openFlags: 0 });
    const none = TestBed.createComponent(SparkModeratorPanelComponent);
    none.componentRef.setInput('context', detailContext());
    none.detectChanges();
    await flush();
    none.detectChanges();
    expect(none.nativeElement.querySelector('.spark-moderator-panel')).toBeNull();

    spark.postEnvelope.mockResolvedValueOnce({ id: 'questions/1', locked: true, canLock: true, canReview: true, canSuspend: false, openFlags: 2, openCaseId: 'ModerationCases/flag/questions/1' });
    const moderator = TestBed.createComponent(SparkModeratorPanelComponent);
    moderator.componentRef.setInput('context', detailContext());
    moderator.detectChanges();
    await flush();
    moderator.detectChanges();
    expect(moderator.nativeElement.querySelector('.spark-unlock')).not.toBeNull();
    expect(moderator.nativeElement.querySelector('.spark-open-flags').textContent).toContain('2');
    // ng-bootstrap's badge: a bare .badge has no shape outside <bs-badge>.
    expect(moderator.nativeElement.querySelector('bs-badge.spark-moderation-locked.badge.text-bg-secondary')).not.toBeNull();
  });

  it('the vote widget disables an arrow the caller holds no right for, but not the active one', async () => {
    spark.postEnvelope.mockResolvedValue([
      { id: 'questions/1', score: 2, up: 2, down: 0, myVote: 1, locked: false, canUpvote: false, canDownvote: false },
    ]);
    const fixture = TestBed.createComponent(SparkVoteComponent);
    fixture.componentRef.setInput('item', { id: 'questions/1', objectTypeId: 'question' });
    fixture.detectChanges();
    await flush();
    await flush();
    fixture.detectChanges();

    // The active arrow withdraws, which needs no right; the other one would be refused.
    expect((fixture.nativeElement.querySelector('.spark-vote-up') as HTMLButtonElement).disabled).toBe(false);
    expect((fixture.nativeElement.querySelector('.spark-vote-down') as HTMLButtonElement).disabled).toBe(true);
  });

  it('the vote widget keeps both arrows for a server that does not report the rights', async () => {
    spark.postEnvelope.mockResolvedValue([{ id: 'questions/1', score: 0, up: 0, down: 0, myVote: 0, locked: false }]);
    const fixture = TestBed.createComponent(SparkVoteComponent);
    fixture.componentRef.setInput('item', { id: 'questions/1', objectTypeId: 'question' });
    fixture.detectChanges();
    await flush();
    await flush();
    fixture.detectChanges();

    expect((fixture.nativeElement.querySelector('.spark-vote-up') as HTMLButtonElement).disabled).toBe(false);
    expect((fixture.nativeElement.querySelector('.spark-vote-down') as HTMLButtonElement).disabled).toBe(false);
  });

  it('the own reputation badge re-reads after a navigation and after the caller votes', async () => {
    let total = 10;
    spark.postEnvelope.mockImplementation((path: string) => Promise.resolve(path === '/moderation/reputation'
      ? { userId: 'u', total, pending: 0, privileges: [], suspended: false }
      : { id: 'questions/1', score: 1, up: 1, down: 0, myVote: 1, locked: false }));
    const fixture = TestBed.createComponent(SparkReputationBadgeComponent);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('10');

    total = 20;
    await TestBed.inject(Router).navigateByUrl('/');
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('20');

    total = 19;
    await TestBed.inject(SparkModerationService).vote('question', 'questions/1', -1);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('19');
  });

  it('the own reputation badge signs the pending part, positive or negative', async () => {
    let pending = 10;
    spark.postEnvelope.mockImplementation(() => Promise.resolve({ userId: 'u', total: 5, pending, privileges: [], suspended: false }));
    const fixture = TestBed.createComponent(SparkReputationBadgeComponent);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.spark-reputation-pending').textContent.trim()).toBe('(+10 moderation.pending)');
    // ng-bootstrap's badge: a bare .badge has no shape outside <bs-badge>.
    expect(fixture.nativeElement.querySelector('bs-badge.spark-reputation-badge.badge.text-bg-secondary')).not.toBeNull();

    pending = -2;
    await TestBed.inject(Router).navigateByUrl('/');
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.spark-reputation-pending').textContent.trim()).toBe('(-2 moderation.pending)');
  });

  it('the review-queue link shows only for a caller who may review, and shares the badge request', async () => {
    let canReview = false;
    spark.postEnvelope.mockImplementation(() => Promise.resolve({ userId: 'u', total: 0, pending: 0, privileges: [], suspended: false, canReview }));
    const link = TestBed.createComponent(SparkReviewQueueLinkComponent);
    const badge = TestBed.createComponent(SparkReputationBadgeComponent);
    link.detectChanges();
    badge.detectChanges();
    await flush();
    link.detectChanges();
    expect(link.nativeElement.querySelector('a')).toBeNull();
    expect(spark.postEnvelope).toHaveBeenCalledTimes(1);

    canReview = true;
    await TestBed.inject(Router).navigateByUrl('/');
    link.detectChanges();
    await flush();
    link.detectChanges();
    expect(link.nativeElement.querySelector('a')?.getAttribute('href')).toBe('/moderation/review');
  });

  it('signed out (the server answers no reputation) the badge and the review-queue link stay empty', async () => {
    spark.postEnvelope.mockResolvedValue(null);
    const link = TestBed.createComponent(SparkReviewQueueLinkComponent);
    const own = TestBed.createComponent(SparkReputationBadgeComponent);
    const author = TestBed.createComponent(SparkReputationBadgeComponent);
    author.componentRef.setInput('userId', 'users/1');
    link.detectChanges();
    own.detectChanges();
    author.detectChanges();
    await flush();
    link.detectChanges();
    own.detectChanges();
    author.detectChanges();

    expect(link.nativeElement.querySelector('a')).toBeNull();
    expect(own.nativeElement.querySelector('.spark-reputation-badge')).toBeNull();
    expect(author.nativeElement.querySelector('.spark-reputation-badge')).toBeNull();
  });

  it('the review queue names each case by its post and links to it', async () => {
    spark.postEnvelope.mockResolvedValue([
      { id: 'ModerationCases/flag/questions/1', kind: 'flag', status: 'open', targetId: 'questions/1', targetType: 'Question', accountIds: [], flagCount: 1, voteCount: 0, summary: 'Spam', openedAtUtc: '2026-09-29T05:00:00Z' },
    ]);
    (spark as any).getEntityTypes = vi.fn().mockResolvedValue([{ id: 'qt', name: 'Question', alias: 'question' }]);
    (spark as any).get = vi.fn().mockResolvedValue({ id: 'questions/1', name: 'Question', breadcrumb: 'How do I revert?' });
    const fixture = TestBed.createComponent(SparkReviewQueueComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await flush();
    fixture.detectChanges();

    expect((spark as any).get).toHaveBeenCalledWith('question', 'questions/1');
    expect(fixture.nativeElement.querySelector('.spark-case-target').textContent.trim()).toBe('How do I revert?');
    // ng-bootstrap's components: plain .list-group-item and .badge markup is unstyled outside them.
    expect(fixture.nativeElement.querySelector('bs-list-group bs-list-group-item button.spark-case')).not.toBeNull();
    const flags = fixture.nativeElement.querySelector('bs-badge.spark-case-flag-count.badge') as HTMLElement;
    expect(flags.textContent!.trim()).toBe('1');
    expect(flags.classList.contains('text-bg-warning')).toBe(true);
  });

  it('calls the removal endpoints, and asks the grounds once', async () => {
    spark.postEnvelope.mockResolvedValue(['spam']);
    const service = TestBed.inject(SparkModerationService);

    await service.remove('song', 'songs/1', 'spam', 'An advertisement.', 'reviewcases/flag/songs/1');
    await service.reinstate('song', 'songs/1');
    await service.removal('song', 'songs/1');
    await service.appeal('song', 'songs/1', 'It is mine.');
    await service.decideAppeal('song', 'songs/1', false, 'It is a copy.');
    await service.notice('song', 'songs/1', { ground: 'spam', explanation: 'Ads.', goodFaith: true });
    await service.grounds();
    await service.grounds();

    expect(spark.postEnvelope.mock.calls).toEqual([
      ['/moderation/remove', { objectTypeId: 'song', id: 'songs/1', ground: 'spam', reason: 'An advertisement.', caseId: 'reviewcases/flag/songs/1' }],
      ['/moderation/reinstate', { objectTypeId: 'song', id: 'songs/1', reason: undefined }],
      ['/moderation/removal', { objectTypeId: 'song', id: 'songs/1' }],
      ['/moderation/appeal', { objectTypeId: 'song', id: 'songs/1', text: 'It is mine.' }],
      ['/moderation/appeal/decide', { objectTypeId: 'song', id: 'songs/1', reinstate: false, reason: 'It is a copy.' }],
      ['/moderation/notice', { objectTypeId: 'song', id: 'songs/1', ground: 'spam', explanation: 'Ads.', goodFaith: true }],
      ['/moderation/grounds', {}],
    ]);
  });

  async function openReport(signedIn: boolean) {
    spark.postEnvelope.mockImplementation((path: string) => Promise.resolve(
      path === '/moderation/grounds' ? ['copyright', 'spam'] : path === '/moderation/reputation' && signedIn ? { userId: 'u', total: 0, pending: 0, privileges: [], suspended: false } : null));
    const fixture = TestBed.createComponent(SparkReportDialogComponent);
    fixture.componentRef.setInput('objectTypeId', 'song');
    fixture.componentRef.setInput('id', 'songs/1');
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    return fixture;
  }

  it('the report dialog needs an e-mail and good faith from someone without an account', async () => {
    const fixture = await openReport(false);
    const dialog = fixture.componentInstance;
    dialog.explanation.set('That is my song.');
    dialog.goodFaith.set(true);
    expect(dialog.canSend()).toBe(false);
    dialog.email.set('rita@example.org');
    dialog.name.set('Rita');

    await dialog.send();

    expect(spark.postEnvelope).toHaveBeenLastCalledWith('/moderation/notice', {
      objectTypeId: 'song', id: 'songs/1', ground: 'copyright', explanation: 'That is my song.', name: 'Rita', email: 'rita@example.org', goodFaith: true,
    });
  });

  it('the report dialog sends no name or e-mail when signed in', async () => {
    const fixture = await openReport(true);
    const dialog = fixture.componentInstance;
    dialog.explanation.set('Spam.');
    dialog.goodFaith.set(true);

    await dialog.send();

    expect(spark.postEnvelope).toHaveBeenLastCalledWith('/moderation/notice', {
      objectTypeId: 'song', id: 'songs/1', ground: 'copyright', explanation: 'Spam.', goodFaith: true,
    });
  });

  async function removalNotice(signedIn: boolean, statement: object | null) {
    spark.postEnvelope.mockImplementation((path: string) => Promise.resolve(
      path === '/moderation/reputation' ? (signedIn ? { userId: 'u', total: 0, pending: 0, privileges: [], suspended: false } : null) : statement));
    const fixture = TestBed.createComponent(SparkRemovalNoticeComponent);
    fixture.componentRef.setInput('objectTypeId', 'song');
    fixture.componentRef.setInput('id', 'songs/1');
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    return fixture;
  }

  it('the removal notice shows the statement and offers the appeal', async () => {
    const fixture = await removalNotice(true, {
      targetId: 'songs/1', targetType: 'Song', ground: 'spam', reason: 'An advertisement.', removedAtUtc: '2026-12-01T10:00:00Z', status: 'removed', canAppeal: true,
    });

    expect(fixture.nativeElement.querySelector('.spark-removal-reason').textContent).toContain('An advertisement.');
    fixture.componentInstance.text.set('It is mine.');
    await fixture.componentInstance.appeal();
    expect(spark.postEnvelope).toHaveBeenCalledWith('/moderation/appeal', { objectTypeId: 'song', id: 'songs/1', text: 'It is mine.' });
  });

  it('the removal notice is empty without a removal, and asks nothing signed out', async () => {
    const none = await removalNotice(true, null);
    expect(none.nativeElement.querySelector('.spark-removal-notice')).toBeNull();

    spark.postEnvelope.mockClear();
    const anonymous = await removalNotice(false, null);
    expect(anonymous.nativeElement.querySelector('.spark-removal-notice')).toBeNull();
    expect(spark.postEnvelope.mock.calls.map(c => c[0])).not.toContain('/moderation/removal');
  });

  it('the moderator panel offers Remove, or Reinstate for removed content', async () => {
    const panel = async (removalStatus: string | null) => {
      spark.postEnvelope.mockResolvedValueOnce({
        id: 'questions/1', locked: false, canLock: false, canReview: false, canSuspend: false, openFlags: 0, openNotices: 0, canRemove: true, removalStatus,
      });
      const fixture = TestBed.createComponent(SparkModeratorPanelComponent);
      fixture.componentRef.setInput('context', detailContext());
      fixture.detectChanges();
      await flush();
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };

    const live = await panel(null);
    expect(live.querySelector('.spark-remove')).not.toBeNull();
    expect(live.querySelector('.spark-reinstate')).toBeNull();

    const removed = await panel('removed');
    expect(removed.querySelector('.spark-reinstate')).not.toBeNull();
    expect(removed.querySelector('.spark-remove')).toBeNull();
  });

  it('describes a validation refusal, a quota and a plain error', () => {
    expect(describeModerationError({ error: { result: { errors: [{ errorMessage: { en: 'This post is locked.' } }] } } })).toBe('This post is locked.');
    expect(describeModerationError({ error: { result: { error: 'You have cast 30 votes today.', retryAfterSeconds: 60 } } })).toBe('You have cast 30 votes today.');
    expect(describeModerationError({ message: 'boom' })).toBe('boom');
  });
});
