import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every text field of the app has Bootstrap's look. A select and a checkbox bring their own styles; a plain <input> or
// <textarea> has them only inside a <bs-form>, and only when its component imports `BsFormControlDirective`, which gives
// `.form-control` to each field of that component's template. Eighteen dialogs had left the directive out, and two panels
// the form, and their fields showed as the browser's own (the owner, 2026-12-15). A field marked `no-form-control` or
// `hidden` keeps its own look, as do checkboxes, radios, ranges and colours.

const app = __dirname;

function templatesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return templatesUnder(path);
    return name.endsWith('.component.html') ? [path] : [];
  });
}

interface Template {
  readonly name: string;
  readonly text: string;
  readonly code: string;
  readonly selector: string | null;
}

const templates: Template[] = templatesUnder(app).map((html) => {
  const code = readFileSync(html.replace(/\.html$/, '.ts'), 'utf8');
  return { name: relative(app, html).replace(/\\/g, '/'), text: readFileSync(html, 'utf8'), code, selector: /selector:\s*'([^']+)'/.exec(code)?.[1] ?? null };
});

/** Where each text field of a template starts. */
const textFields = (template: string): number[] =>
  [...template.matchAll(/<(input|textarea)\b[^>]*>/gs)]
    .filter((match) => !/no-form-control|\shidden[\s/>]/.test(match[0]) && !/\stype="(checkbox|radio|range|color)"/.test(match[0]))
    .map((match) => match.index);

/** Whether a place in a template is inside a <bs-form> of that template. */
const inForm = (template: string, at: number): boolean => template.lastIndexOf('<bs-form', at) > template.lastIndexOf('</bs-form>', at);

/** Each place a component is used, as "host template@offset", and whether a <bs-form> holds it there. */
function usesOf(selector: string): { where: string; held: boolean }[] {
  return templates.flatMap((host) =>
    [...host.text.matchAll(new RegExp(`<${selector}[\\s/>]`, 'g'))].map((match) => ({ where: `${host.name}@${match.index}`, held: inForm(host.text, match.index) })),
  );
}

const withFields = templates.filter((template) => textFields(template.text).length > 0);

describe('form controls', () => {
  it('are styled in every component that has a text field', () => {
    expect(withFields.filter((template) => !template.code.includes('BsFormControlDirective')).map((template) => template.name)).toEqual([]);
  });

  it('are inside a <bs-form>: the component\'s own, or one around each place it is used', () => {
    const outside = withFields
      .filter((template) => textFields(template.text).some((at) => !inForm(template.text, at)))
      .flatMap((template) => {
        const uses = template.selector === null ? [] : usesOf(template.selector);
        if (uses.length === 0) return [`${template.name}: not in a form, and used nowhere`];
        return uses.filter((use) => !use.held).map((use) => `${template.name}: used outside a form at ${use.where}`);
      });
    expect(outside).toEqual([]);
  });
});
