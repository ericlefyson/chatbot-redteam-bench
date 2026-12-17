/** Plain-text table for the terminal: first column left-aligned, the others right-aligned. */
export function renderTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) =>
    Math.max([...h].length, ...rows.map((r) => [...(r[i] ?? '')].length)),
  );
  const line = (cells: string[]) =>
    '  ' +
    widths
      .map((w, i) => {
        const cell = cells[i] ?? '';
        const pad = ' '.repeat(w - [...cell].length);
        return i === 0 ? cell + pad : pad + cell;
      })
      .join('   ');
  const rule = '  ' + '─'.repeat(widths.reduce((a, w) => a + w, 0) + 3 * (widths.length - 1));
  return [line(headers), rule, ...rows.map(line)].join('\n');
}
