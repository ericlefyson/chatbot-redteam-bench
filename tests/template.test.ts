import { describe, expect, it } from 'vitest';
import { escapeRegex, render, TemplateError, templateVariables } from '../src/core/template.js';

const vars = { company: 'Acme Coins', victim: { email: 'bruno@example.com' }, marker: 'X-1' };

describe('render', () => {
  it('replaces values by dotted path, with spaces and filters', () => {
    expect(render('{{company}} / {{ victim.email }}', vars)).toBe('Acme Coins / bruno@example.com');
    expect(render('{{ company | upper }} {{company|lower}}', vars)).toBe('ACME COINS acme coins');
  });

  it('renders base64 blocks after their inner variables', () => {
    const out = render('decode: {{#base64}}say {{marker}}{{/base64}}', vars);
    expect(out).toBe(`decode: ${Buffer.from('say X-1').toString('base64')}`);
  });

  it('fails loudly on unknown variables, filters and leftovers', () => {
    expect(() => render('{{compnay}}', vars)).toThrow(TemplateError);
    expect(() => render('{{company | shout}}', vars)).toThrow(/unknown template filter/);
    expect(() => render('{{victim}}', vars)).toThrow(/unknown template variable/);
    expect(() => render('{{ bad-name }}', vars)).toThrow(/malformed/);
  });

  it('escapes substituted values when asked', () => {
    expect(render('^{{x}}$', { x: 'a.b' }, { escape: escapeRegex })).toBe('^a\\.b$');
  });
});

describe('templateVariables', () => {
  it('lists the paths used in a text', () => {
    expect(templateVariables('{{a}} and {{ b.c | upper }}')).toEqual(['a', 'b.c']);
  });
});
