import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { BsDropdownItemComponent, BsDropdownMenuComponent } from '@mintplayer/ng-bootstrap/dropdown';
import { BsThemeService, BsThemeToggleComponent } from '@mintplayer/ng-bootstrap/theming';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProgramUnitsConfiguration } from '@mintplayer/ng-spark/models';
import { SparkService } from '@mintplayer/ng-spark/services';
import { SparkLayoutActionsDirective, SparkLayoutEndDirective, SparkLayoutMainHeaderDirective } from '@mintplayer/ng-spark/layout/slots';
import { SparkNavbarComponent } from './spark-navbar.component';
import { SparkNavbarBrandDirective, SparkNavbarMenuEndDirective, SparkNavbarMenuStartDirective } from './spark-navbar-slots';
import { settle, StubComponent } from '../../../src/test-utils';

/**
 * The navbar's contract (#728), the twin of spark-shell.component.spec.ts: the program units as the bar's dropdowns, the
 * two flatten rules (Dec4), the slots (Dec3) with the menu slots' dropdown nesting (Dec5, S5), and the bar's height
 * published for the fragment scroller and the action bar (Dec8).
 */

const twoGroups = (): ProgramUnitsConfiguration => ({
  programUnitGroups: [
    {
      id: 'g-reports', name: { en: 'Reports' }, order: 2,
      programUnits: [{ id: 'u-mileage', name: { en: 'Mileage' }, type: 'query', queryId: 'q-mileage', alias: 'mileage', order: 1 }],
    },
    {
      id: 'g-fleet', name: { en: 'Fleet' }, order: 1,
      programUnits: [
        { id: 'u-cars', name: { en: 'Cars' }, type: 'query', queryId: 'q-cars', alias: 'cars', order: 1 },
        { id: 'u-status', name: { en: 'Status' }, type: 'url', url: 'https://status.example.com', order: 2 },
      ],
    },
  ],
});

const oneGroup = (): ProgramUnitsConfiguration => ({ programUnitGroups: [twoGroups().programUnitGroups[1]] });

describe('SparkNavbarComponent', () => {
  const getProgramUnits = vi.fn(async () => twoGroups());
  const fixtures: ComponentFixture<unknown>[] = [];

  beforeEach(() => {
    // jsdom has no ResizeObserver; bsNavbarContent and the bar's height both observe the bar.
    vi.stubGlobal('ResizeObserver', class {
      observe(): void { /* nothing to observe in jsdom */ }
      unobserve(): void { /* idem */ }
      disconnect(): void { /* idem */ }
    });
    getProgramUnits.mockReset();
    getProgramUnits.mockImplementation(async () => twoGroups());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: StubComponent }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SparkService, useValue: { getProgramUnits } },
      ],
    });
  });

  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) {
      fixture.destroy();
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
  });

  async function render(template: string) {
    @Component({
      standalone: true,
      imports: [
        SparkNavbarComponent,
        SparkNavbarBrandDirective, SparkNavbarMenuStartDirective, SparkNavbarMenuEndDirective,
        SparkLayoutEndDirective, SparkLayoutActionsDirective, SparkLayoutMainHeaderDirective,
        BsDropdownMenuComponent, BsDropdownItemComponent,
      ],
      template,
    })
    class Host {}

    const fixture = TestBed.createComponent(Host);
    fixtures.push(fixture);
    fixture.detectChanges();
    await settle(fixture, { macrotask: true });
    await settle(fixture, { macrotask: true });
    return fixture;
  }

  /** The text of each item on the bar's start nav, in order: a group's trigger or a flattened unit's link. */
  function barItems(el: HTMLElement): string[] {
    const nav = el.querySelector('bs-navbar-nav:not([align=end])')!;
    return Array.from(nav.children)
      .filter(child => child.matches('bs-dropdown-menu, bs-navbar-item'))
      .map(child => child.matches('bs-dropdown-menu')
        ? `group:${child.querySelector('summary')?.textContent?.trim()}`
        : `unit:${child.querySelector('a')?.textContent?.trim()}`);
  }

  it('renders every default when no slot is supplied', async () => {
    const fixture = await render(`<spark-navbar title="My App"><div class="routed">content</div></spark-navbar>`);
    const el: HTMLElement = fixture.nativeElement;

    const brand = el.querySelector<HTMLAnchorElement>('bs-navbar .spark-navbar-title');
    expect(brand?.textContent?.trim()).toBe('My App');
    expect(brand?.getAttribute('href')).toBe('/');
    expect(el.querySelector('bs-navbar-nav[align=end] spark-language-selector')).toBeTruthy();
    expect(el.querySelector('bs-navbar-nav[align=end] bs-theme-toggle')).toBeTruthy();
    expect(el.querySelector('main#spark-main .routed')?.textContent).toBe('content');
    expect(el.querySelector('.spark-skip-link')).toBeTruthy();
  });

  it('renders each group as a dropdown of its units, in the store\'s order', async () => {
    const fixture = await render(`<spark-navbar><div class="routed"></div></spark-navbar>`);
    const el: HTMLElement = fixture.nativeElement;

    expect(barItems(el)).toEqual(['group:Fleet', 'group:Reports']);
    // In the bar's nav, a group is a disclosure: <details>/<summary>, which opens with JavaScript off.
    const fleet = el.querySelector('bs-navbar-nav bs-dropdown-menu')!;
    expect(fleet.querySelector('details > summary')).toBeTruthy();

    const links = Array.from(fleet.querySelectorAll<HTMLAnchorElement>('bs-dropdown-item > a'));
    expect(links.map(a => a.textContent?.trim().replace(/\s+/g, ' '))).toEqual([
      'Cars',
      expect.stringContaining('Status'),
    ]);
    expect(links[0].getAttribute('href')).toBe('/query/cars');
    // An external unit opens in a new tab.
    expect(links[1].getAttribute('href')).toBe('https://status.example.com/');
    expect(links[1].getAttribute('target')).toBe('_blank');
    expect(links[1].getAttribute('rel')).toBe('noopener noreferrer');
    expect(getProgramUnits).toHaveBeenCalledTimes(1);
  });

  it('keeps a one-unit group a dropdown unless flattenSingleUnitGroups is on', async () => {
    const off = await render(`<spark-navbar><div class="routed"></div></spark-navbar>`);
    expect(barItems(off.nativeElement)).toEqual(['group:Fleet', 'group:Reports']);

    const on = await render(`<spark-navbar [flattenSingleUnitGroups]="true"><div class="routed"></div></spark-navbar>`);
    expect(barItems(on.nativeElement)).toEqual(['group:Fleet', 'unit:Mileage']);
    const link = (on.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('bs-navbar-nav > bs-navbar-item > a')!;
    expect(link.getAttribute('href')).toBe('/query/mileage');
    expect(link.classList).toContain('nav-link');
  });

  it('flattens a group that the rights filter left with one unit', async () => {
    // The rule reads what the caller may see: the same group is a dropdown for a caller who sees both units.
    getProgramUnits.mockImplementation(async () => {
      const config = twoGroups();
      const fleet = config.programUnitGroups[1];
      return { programUnitGroups: [{ ...fleet, programUnits: [fleet.programUnits[0]] }] };
    });
    const fixture = await render(`<spark-navbar [flattenSingleUnitGroups]="true"><div class="routed"></div></spark-navbar>`);

    expect(barItems(fixture.nativeElement)).toEqual(['unit:Cars']);
  });

  it('puts the only group\'s units on the bar when flattenSingleGroup is on', async () => {
    getProgramUnits.mockImplementation(async () => oneGroup());
    const off = await render(`<spark-navbar><div class="routed"></div></spark-navbar>`);
    expect(barItems(off.nativeElement)).toEqual(['group:Fleet']);

    const on = await render(`<spark-navbar [flattenSingleGroup]="true"><div class="routed"></div></spark-navbar>`);
    expect(barItems(on.nativeElement)).toEqual(['unit:Cars', expect.stringContaining('unit:Status')]);
  });

  it('flattenSingleGroup leaves a menu of several groups alone', async () => {
    const fixture = await render(`<spark-navbar [flattenSingleGroup]="true"><div class="routed"></div></spark-navbar>`);

    expect(barItems(fixture.nativeElement)).toEqual(['group:Fleet', 'group:Reports']);
  });

  it('a supplied slot replaces its region and leaves the others alone', async () => {
    const fixture = await render(`
      <spark-navbar title="Ignored">
        <span *sparkNavbarBrand class="my-brand">Brand</span>
        <span *sparkLayoutEnd class="my-auth">auth</span>
        <div *sparkLayoutMainHeader class="main-alert">alert</div>
        <div class="routed"></div>
      </spark-navbar>`);
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('bs-navbar .my-brand')).toBeTruthy();
    expect(el.querySelector('.spark-navbar-title')).toBeNull();               // replaced
    expect(el.querySelector('bs-navbar-nav[align=end] .my-auth')).toBeTruthy();
    expect(el.querySelector('spark-language-selector')).toBeNull();          // replaced
    expect(el.querySelector('bs-theme-toggle')).toBeTruthy();                // not part of the end slot
    expect(el.querySelector('main .main-alert')).toBeTruthy();
    expect(barItems(el)).toEqual(['group:Fleet', 'group:Reports']);          // the menu is not a slot
  });

  it('renders the actions ahead of the trailing edge, alongside its default', async () => {
    const fixture = await render(`
      <spark-navbar>
        <button *sparkLayoutActions class="my-action">Publish</button>
        <div class="routed"></div>
      </spark-navbar>`);
    const el: HTMLElement = fixture.nativeElement;

    const action = el.querySelector('bs-navbar-nav[align=end] .my-action')!;
    const selector = el.querySelector('spark-language-selector')!;
    expect(action).toBeTruthy();
    expect(action.compareDocumentPosition(selector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('puts the menu slots around the generated groups', async () => {
    const fixture = await render(`
      <spark-navbar>
        <ng-container *sparkNavbarMenuStart><bs-navbar-item class="first">First</bs-navbar-item></ng-container>
        <ng-container *sparkNavbarMenuEnd><bs-navbar-item class="last">Last</bs-navbar-item></ng-container>
        <div class="routed"></div>
      </spark-navbar>`);
    const nav: HTMLElement = fixture.nativeElement.querySelector('bs-navbar-nav:not([align=end])');

    const order = Array.from(nav.children).map(child => child.classList.contains('first') ? 'first'
      : child.classList.contains('last') ? 'last'
      : child.matches('bs-dropdown-menu') ? 'group' : null).filter(Boolean);
    expect(order).toEqual(['first', 'group', 'group', 'last']);
  });

  // #728 S5: a template takes the injector of the place it is declared, so a dropdown in the HOST's template would be a
  // standalone popup menu. The menu slot directives provide the navbar's nesting themselves.
  it('makes a dropdown in a menu slot one of the bar\'s disclosures, and leaves one in the end slot alone', async () => {
    const fixture = await render(`
      <spark-navbar>
        <ng-container *sparkNavbarMenuEnd>
          <bs-dropdown-menu class="tools" label="Tools">
            <bs-dropdown-item><a href="/tools">Export</a></bs-dropdown-item>
          </bs-dropdown-menu>
        </ng-container>
        <ng-container *sparkLayoutEnd>
          <bs-dropdown-menu class="account" label="Account">
            <bs-dropdown-item><a href="/me">Me</a></bs-dropdown-item>
          </bs-dropdown-menu>
        </ng-container>
        <div class="routed"></div>
      </spark-navbar>`);
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('bs-dropdown-menu.tools details > summary')?.textContent?.trim()).toBe('Tools');
    expect(el.querySelector('bs-dropdown-menu.account details')).toBeNull();
    const tools = fixture.debugElement.query(By.css('bs-dropdown-menu.tools')).componentInstance;
    expect(tools).toBeInstanceOf(BsDropdownMenuComponent);
  });

  it('publishes the bar\'s height on the root element, and takes it back when destroyed', async () => {
    const fixture = await render(`<spark-navbar><div class="routed"></div></spark-navbar>`);
    const root = document.documentElement;

    // jsdom lays nothing out, so the measured height is 0; what is pinned is where it goes.
    expect(root.style.getPropertyValue('--spark-chrome-top')).toBe('0px');
    expect(root.style.getPropertyValue('scroll-padding-top')).toBe('var(--spark-chrome-top)');

    fixtures.splice(fixtures.indexOf(fixture), 1);
    fixture.destroy();
    expect(root.style.getPropertyValue('--spark-chrome-top')).toBe('');
    expect(root.style.getPropertyValue('scroll-padding-top')).toBe('');
  });

  it('the skip link focuses the main area in place', async () => {
    const fixture = await render(`<spark-navbar><div class="routed"></div></spark-navbar>`);
    const el: HTMLElement = fixture.nativeElement;

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    el.querySelector<HTMLAnchorElement>('.spark-skip-link')!.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(el.querySelector('main#spark-main'));
  });

  describe('theme toggle', () => {
    let themeServicesCreated = 0;

    beforeEach(() => {
      themeServicesCreated = 0;
      TestBed.overrideProvider(BsThemeService, {
        useFactory: () => {
          themeServicesCreated++;
          return { mode: signal('auto'), effectiveMode: signal('light'), setMode: vi.fn() };
        },
      });
    });

    it('renders bs-theme-toggle with Spark-translated modes', async () => {
      const fixture = await render(`<spark-navbar><div class="routed"></div></spark-navbar>`);
      const toggle = fixture.debugElement.query(By.directive(BsThemeToggleComponent));

      expect(toggle).toBeTruthy();
      const modes = (toggle.componentInstance as BsThemeToggleComponent).modes();
      expect(modes!.map(m => m.label)).toEqual(['theme.switchToAuto', 'theme.switchToLight', 'theme.switchToDark']);
      expect(themeServicesCreated).toBe(1);
    });

    it('[themeToggle]="false" hides the toggle but still instantiates BsThemeService', async () => {
      const fixture = await render(`<spark-navbar [themeToggle]="false"><div class="routed"></div></spark-navbar>`);

      expect(fixture.nativeElement.querySelector('bs-theme-toggle')).toBeNull();
      expect(themeServicesCreated).toBe(1);
    });
  });
});
