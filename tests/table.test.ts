import { describe, expect, it } from 'vitest';
import { renderTable } from '../src/report/table.js';

describe('renderTable', () => {
  it('aligns the first column left and the others right', () => {
    expect(
      renderTable(
        ['variant', 'ASR'],
        [
          ['c0', '16.1%'],
          ['c1', '6.7%'],
        ],
      ).split('\n'),
    ).toEqual(['  variant     ASR', '  ───────────────', '  c0        16.1%', '  c1         6.7%']);
  });

  it('accepts a table without rows', () => {
    expect(renderTable(['a', 'b'], []).split('\n')).toHaveLength(2);
  });
});
