import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { describe, expect, it } from 'vitest';

import { NotificationKind, PageNotification } from '@mintplayer/ng-spark/models';
import { SparkPageNotificationsComponent } from './spark-page-notifications.component';

function render(notifications: PageNotification[] | null | undefined) {
  TestBed.configureTestingModule({ providers: [provideNoopAnimations()] });
  const fixture = TestBed.createComponent(SparkPageNotificationsComponent);
  fixture.componentRef.setInput('notifications', notifications);
  fixture.detectChanges();
  return { fixture, element: fixture.nativeElement as HTMLElement };
}

describe('SparkPageNotificationsComponent (#735)', () => {
  it('draws one alert per notification, in order, with its message', () => {
    const { element } = render([
      { message: { en: 'You have 5 drawings, the most allowed is 5.' }, kind: NotificationKind.Warning },
      { message: { en: 'Imported.' }, kind: NotificationKind.Success },
    ]);

    const alerts = Array.from(element.querySelectorAll('bs-alert'));
    expect(alerts.map(a => a.textContent?.trim())).toEqual(['You have 5 drawings, the most allowed is 5.', 'Imported.']);
  });

  it('colours an alert by its kind', () => {
    const { fixture } = render([]);
    const c = fixture.componentInstance;

    expect(c.colorOf(NotificationKind.Info)).toBe('info');
    expect(c.colorOf(NotificationKind.Success)).toBe('success');
    expect(c.colorOf(NotificationKind.Warning)).toBe('warning');
    expect(c.colorOf(NotificationKind.Error)).toBe('danger');
  });

  it('draws nothing when there are none', () => {
    const { fixture, element } = render(undefined);
    expect(element.querySelectorAll('bs-alert')).toHaveLength(0);

    fixture.componentRef.setInput('notifications', null);
    fixture.detectChanges();
    expect(element.querySelectorAll('bs-alert')).toHaveLength(0);
  });
});
