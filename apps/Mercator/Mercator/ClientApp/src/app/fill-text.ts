/** `template` with `{0}`, `{1}`, … filled in. A name is put in as it is: in a replacement text, `$&` and `$$` would mean something. */
export function fillText(template: string, ...args: readonly unknown[]): string {
  return args.reduce<string>((text, arg, i) => text.replace(`{${i}}`, () => String(arg)), template);
}
