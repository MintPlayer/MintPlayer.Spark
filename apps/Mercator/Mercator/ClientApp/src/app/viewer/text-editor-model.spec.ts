// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildMText, parseMText } from '@mintplayer/mercator-snap';
import { cssColor, htmlToParagraphs, paragraphsToHtml, parseCssColor } from './text-editor-model';

const rootOf = (html: string): HTMLElement => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
};

describe('text editor model', () => {
  it('reads colours both ways', () => {
    expect(parseCssColor('rgb(1, 2, 3)')).toEqual({ rgb: [1, 2, 3] });
    expect(parseCssColor('#ff0000')).toEqual({ rgb: [255, 0, 0] });
    expect(parseCssColor('red')).toBeNull();
    expect(cssColor({ aci: 1 })).toBe('rgb(255, 0, 0)');
  });

  it('makes two paragraphs of two divs', () => {
    const paragraphs = htmlToParagraphs(rootOf('<div>Eerste</div><div>Tweede</div>'));
    expect(paragraphs.map((p) => p.map((r) => r.text).join(''))).toEqual(['Eerste', 'Tweede']);
    expect(buildMText(paragraphs)).toContain('\\P');
  });

  it('reads bold, italic, underline, a height and a colour per run', () => {
    const paragraphs = htmlToParagraphs(
      rootOf('<div><b>vet</b> <i>schuin</i> <u>onder</u> <span data-h="2.5" style="color: rgb(255, 0, 0)">groot</span></div>'),
    );
    const runs = paragraphs[0];
    expect(runs.find((r) => r.text === 'vet')).toMatchObject({ bold: true });
    expect(runs.find((r) => r.text === 'schuin')).toMatchObject({ italic: true });
    expect(runs.find((r) => r.text === 'onder')).toMatchObject({ underline: true });
    expect(runs.find((r) => r.text === 'groot')).toMatchObject({ height: 2.5, color: { rgb: [255, 0, 0] } });
  });

  it('round-trips MTEXT codes through the editor html', () => {
    const codes = '\\Lgevoed\\l en gewoon\\Pvolgende alinea';
    const back = buildMText(htmlToParagraphs(rootOf(paragraphsToHtml(parseMText(codes), 1))));
    expect(parseMText(back)).toEqual(parseMText(codes));
  });
});
