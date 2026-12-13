import { describe, expect, it } from 'vitest';
import { reportHtml, reportText, type Report } from './report';

const REPORT: Report = {
  title: 'Helmert',
  facts: [['Scale', '1.000012'], ['Points', '3']],
  tables: [{ title: 'Residuals', columns: [{ label: 'Point' }, { label: 'dX', right: true }], rows: [['1', '0.012'], ['P<2>', '-0.003']] }],
  remarks: ['1 point was left out & not used.'],
};

describe('a report (surveying PRD D22)', () => {
  it('stands in columns as text', () => {
    expect(reportText(REPORT).split('\r\n')).toEqual([
      'Helmert',
      '=======',
      '',
      'Scale   1.000012',
      'Points  3',
      '',
      'Residuals',
      'Point      dX',
      '-----  ------',
      '1       0.012',
      'P<2>   -0.003',
      '',
      '1 point was left out & not used.',
      '',
    ]);
  });

  it('is a page of its own as HTML, and takes no text for markup', () => {
    const page = reportHtml(REPORT, 'nl');
    expect(page).toMatch(/^<!DOCTYPE html>\n<html lang="nl">/u);
    expect(page).toContain('<th>Point</th><th class="right">dX</th>');
    expect(page).toContain('<td>P&lt;2&gt;</td><td class="right">-0.003</td>');
    expect(page).toContain('<p>1 point was left out &amp; not used.</p>');
  });
});
