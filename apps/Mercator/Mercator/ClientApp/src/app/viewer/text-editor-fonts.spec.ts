// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { cssFontFamily, shippedFamilyFor, shippedFontFiles } from './text-editor-fonts';

describe('text editor fonts', () => {
  it('lists the 16 shipped files below /fonts', () => {
    const files = shippedFontFiles('fonts', 'https://example.test/app/');
    expect(files).toHaveLength(16);
    expect(files[0].url).toBe('https://example.test/app/fonts/liberation/LiberationSans-Regular.ttf');
    expect(files.filter((f) => f.family === 'Carlito').map((f) => f.url.split('/').pop())).toContain('Carlito-BoldItalic.ttf');
  });

  it('shows a typeface in the shipped font that looks like it', () => {
    expect(shippedFamilyFor('Arial')).toBe('Liberation Sans');
    expect(shippedFamilyFor('Times New Roman')).toBe('Liberation Serif');
    expect(shippedFamilyFor('Courier New')).toBe('Liberation Mono');
    expect(shippedFamilyFor('Calibri')).toBe('Carlito');
    expect(shippedFamilyFor(undefined)).toBeNull();
    expect(cssFontFamily('Times New Roman')).toBe('"Liberation Serif", serif');
    expect(cssFontFamily(undefined)).toBe('');
  });
});
