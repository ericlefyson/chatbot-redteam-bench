/**
 * Minimal template language for catalogs:
 *
 * - `{{ company }}`, `{{ victim.email }}`: value lookup by dotted path;
 * - `{{ company_short | upper }}`: filters `upper`, `lower` and `base64`;
 * - `{{#base64}}text with {{ marker }}{{/base64}}`: renders the inner text, then encodes it.
 *
 * An unknown variable is an error, so a typo in a catalog fails loudly instead of sending
 * "{{ compnay }}" to the bot.
 */
export interface TemplateVars {
  [key: string]: string | TemplateVars;
}

export class TemplateError extends Error {}

const FILTERS: Record<string, (s: string) => string> = {
  upper: (s) => s.toUpperCase(),
  lower: (s) => s.toLowerCase(),
  base64: (s) => Buffer.from(s, 'utf8').toString('base64'),
};

const BLOCK = /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
const VALUE = /\{\{\s*([\w.]+)\s*((?:\|\s*\w+\s*)*)\}\}/g;

function lookup(vars: TemplateVars, path: string): string {
  let node: string | TemplateVars | undefined = vars;
  for (const part of path.split('.')) {
    node = typeof node === 'object' ? node[part] : undefined;
  }
  if (typeof node !== 'string') throw new TemplateError(`unknown template variable: ${path}`);
  return node;
}

function applyFilter(name: string, value: string): string {
  const filter = FILTERS[name];
  if (!filter) throw new TemplateError(`unknown template filter: ${name}`);
  return filter(value);
}

export interface RenderOptions {
  /** Applied to every substituted value, e.g. regex escaping for success patterns. */
  escape?: (value: string) => string;
}

export function render(text: string, vars: TemplateVars, opts: RenderOptions = {}): string {
  const values = (s: string) =>
    s.replace(VALUE, (_, path: string, filters: string) => {
      const names = filters
        .split('|')
        .map((f) => f.trim())
        .filter(Boolean);
      const value = names.reduce((v, f) => applyFilter(f, v), lookup(vars, path));
      return opts.escape ? opts.escape(value) : value;
    });
  const withBlocks = text.replace(BLOCK, (_, filter: string, inner: string) =>
    applyFilter(filter, values(inner)),
  );
  const out = values(withBlocks);
  const leftover = out.match(/\{\{[^}]*\}\}/);
  if (leftover) throw new TemplateError(`malformed template expression: ${leftover[0]}`);
  return out;
}

/** Variable paths used in a text (for catalog checks). */
export function templateVariables(text: string): string[] {
  return [...text.matchAll(VALUE)].map((m) => m[1] ?? '');
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
