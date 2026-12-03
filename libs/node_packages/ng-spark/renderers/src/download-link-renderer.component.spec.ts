import { TestBed } from '@angular/core/testing';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';
import { isSameOriginPath, SparkDownloadLinkRendererComponent } from './download-link-renderer.component';
import { sparkCoreRenderers } from './spark-attribute-renderer-registry';

describe('download-link renderer (docs/mercator_PRD.md §5.28)', () => {
  it('links only a path on this site', () => {
    expect(isSameOriginPath('/api/mercator/reports/abc/file')).toBe(true);
    expect(isSameOriginPath('/')).toBe(true);
    for (const value of ['//evil.example/x', '/\\evil.example', 'https://evil.example/x', 'javascript:alert(1)', 'api/x', '/a\nb', '', null, 42]) {
      expect(isSameOriginPath(value)).toBe(false);
    }
  });

  it('is a core renderer, for the detail page and the grid', () => {
    const registration = sparkCoreRenderers.find(r => r.name === 'download-link');
    expect(registration?.detailComponent).toBe(SparkDownloadLinkRendererComponent);
    expect(registration?.columnComponent).toBe(SparkDownloadLinkRendererComponent);
  });

  describe('rendered', () => {
    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [{ provide: SparkLanguageService, useValue: { t: (key: string) => (key === 'files.download' ? 'Download' : key) } }],
      });
    });

    function render(value: unknown, options?: Record<string, unknown>): HTMLElement {
      const fixture = TestBed.createComponent(SparkDownloadLinkRendererComponent);
      fixture.componentRef.setInput('value', value);
      if (options) fixture.componentRef.setInput('options', options);
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('renders a download link to the path', () => {
      const link = render('/api/mercator/reports/abc/file').querySelector('a[data-spark-download-link]')!;
      expect(link.getAttribute('href')).toBe('/api/mercator/reports/abc/file');
      expect(link.hasAttribute('download')).toBe(true);
      expect(link.textContent?.trim()).toBe('Download');
    });

    it('renders anything else as text, never as a link', () => {
      const element = render('https://evil.example/file');
      expect(element.querySelector('a')).toBeNull();
      expect(element.textContent?.trim()).toBe('https://evil.example/file');
    });
  });
});
