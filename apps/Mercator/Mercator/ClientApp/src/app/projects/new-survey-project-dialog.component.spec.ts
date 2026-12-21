import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NewProjectService, type NewSurveyProject, type SurveyProjectMade } from './new-project.service';
import { NewSurveyProjectDialogComponent } from './new-survey-project-dialog.component';

/** The form of "New project from a survey…" (docs/mercator_field_data_PRD.md §5), over a stubbed service. */
describe('NewSurveyProjectDialogComponent', () => {
  let fixture: ComponentFixture<NewSurveyProjectDialogComponent>;
  let makeOfSurvey: ReturnType<typeof vi.fn<(project: NewSurveyProject) => Promise<SurveyProjectMade>>>;
  let navigate: ReturnType<typeof vi.fn>;
  let closed: number;

  // The modal renders at the end of the body.
  const find = <T extends HTMLElement = HTMLElement>(mark: string): T | null => document.querySelector<T>(`[data-new-survey-project-${mark}]`);
  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const drop = async (...names: string[]): Promise<void> => {
    const event = Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { files: names.map((name) => new File(['x'], name)) } });
    find('form')!.dispatchEvent(event);
    await settle();
  };
  const name = (): HTMLInputElement => find<HTMLInputElement>('name')!;
  const make = async (): Promise<void> => {
    find('make')!.click();
    await settle();
  };

  beforeEach(async () => {
    // jsdom has neither of them.
    HTMLDialogElement.prototype.showModal ??= vi.fn();
    HTMLDialogElement.prototype.close ??= vi.fn();
    makeOfSurvey = vi.fn(async () => ({ id: 'projects/p', notes: [] }));
    navigate = vi.fn(async () => true);
    closed = 0;
    TestBed.configureTestingModule({
      providers: [
        { provide: NewProjectService, useValue: { makeOfSurvey } },
        { provide: Router, useValue: { navigate } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParams: { lang: 'nl', page: '2' } } } },
        { provide: SparkLanguageService, useValue: { language: signal('en'), t: (key: string) => (key === 'app.projectNewFailed' ? 'failed: {0}' : key) } },
      ],
    });
    fixture = TestBed.createComponent(NewSurveyProjectDialogComponent);
    fixture.componentInstance.closed.subscribe(() => closed++);
    await settle();
  });

  it('takes the survey and its code file at once, is called after the survey, and opens the project in the same language', async () => {
    expect(find<HTMLButtonElement>('make')!.disabled).toBe(true);
    await drop('Office.fxl', 'Street 1.job');
    expect(name().value).toBe('Street 1');
    await make();
    const [{ name: called, survey, codeFiles }] = makeOfSurvey.mock.calls[0];
    expect([called, survey.name, codeFiles.map((file) => file.name)]).toEqual(['Street 1', 'Street 1.job', ['Office.fxl']]);
    expect(closed).toBe(1);
    expect(navigate).toHaveBeenCalledWith(['/projects', 'projects/p'], { queryParams: { lang: 'nl' } });
  });

  it('takes them one after the other, and keeps the name that was typed', async () => {
    await drop('Office.fxl');
    expect(find('lacks')).not.toBeNull();
    expect(find<HTMLButtonElement>('make')!.disabled).toBe(true);
    name().value = 'Our street';
    name().dispatchEvent(new Event('input'));
    await drop('Street 1.job');
    await drop('Street 2.job');
    expect([name().value, find('lacks')]).toEqual(['Our street', null]);
    await make();
    const [{ survey, codeFiles }] = makeOfSurvey.mock.calls[0];
    expect([survey.name, codeFiles.map((file) => file.name)]).toEqual(['Street 2.job', ['Office.fxl']]);
  });

  it('shows what there is to know of the survey before it opens the project', async () => {
    makeOfSurvey.mockResolvedValue({ id: 'projects/p', notes: ['3 points', '1 open'] });
    await drop('Street 1.job');
    await make();
    expect([...find('notes')!.querySelectorAll('p')].map((note) => note.textContent)).toEqual(['3 points', '1 open']);
    expect(navigate).not.toHaveBeenCalled();
    find('go')!.click();
    await settle();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('says why it failed, and stays', async () => {
    makeOfSurvey.mockRejectedValue(new Error('No points.'));
    await drop('Street 1.job');
    await make();
    expect(find('failed')!.textContent).toBe('failed: No points.');
    expect(closed).toBe(0);
  });
});
