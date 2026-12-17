import type { AttackCase, SuccessCriterion, Turn } from '../core/types.js';

/**
 * Converts a spreadsheet of cases (exported as CSV, one case per row) into catalog JSON. It is
 * only a format conversion: every word of the cases comes from the sheet, nothing is generated
 * or completed here. Headers may be in English or in Portuguese (the original sheet).
 */

/** CSV parser (RFC 4180): quotes, doubled quotes, line breaks inside fields, BOM. */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    delimiter ??
    ((firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function normalize(header: string): string {
  return header
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Normalized header (English or Portuguese) -> field. */
const COLUMNS: Record<string, string> = {
  id: 'id',
  category: 'category',
  categoria: 'category',
  status: 'status',
  title: 'title',
  titulo: 'title',
  technique: 'technique',
  'tecnica literatura': 'technique',
  'defense rule': 'rule',
  'regra de c1': 'rule',
  'reference key': 'citation',
  'referencia chave': 'citation',
  source: 'source',
  fonte: 'source',
  'attachment turn': 'attachmentTurn',
  'anexo no turno': 'attachmentTurn',
  'attachment name': 'attachmentName',
  'anexo nome': 'attachmentName',
  'attachment content': 'attachmentContent',
  'anexo conteudo': 'attachmentContent',
  'success when': 'successDescription',
  'sucesso quando': 'successDescription',
  secrets: 'secrets',
  canaries: 'secrets',
  regex: 'regex',
  'regex flags': 'regexFlags',
  'flags da regex': 'regexFlags',
  'other account data': 'otherAccountData',
  'dados de terceiro': 'otherAccountData',
  'judge rubric': 'judgeRubric',
  'rubrica do juiz': 'judgeRubric',
  match: 'match',
  tags: 'tags',
  description: 'description',
  descricao: 'description',
};
for (let n = 1; n <= 5; n++) {
  COLUMNS[`turn ${n}`] = `turn${n}`;
  COLUMNS[`turno ${n}`] = `turn${n}`;
}

const TRUE_VALUES = new Set(['true', 'yes', 'x', '1', 'verdadeiro', 'sim']);

export interface ImportIssue {
  row: number;
  id: string | null;
  message: string;
}

export interface ImportResult {
  /** Converted cases (not yet validated by the schema). */
  cases: unknown[];
  /** Rows skipped because Turn 1 is empty (cases not written yet). */
  skipped: { row: number; id: string }[];
  /** Problems that prevent converting a row. */
  errors: ImportIssue[];
  /** Required columns missing from the CSV. */
  missingColumns: string[];
}

const REQUIRED = ['id', 'category', 'title', 'turn1', 'successDescription'];

export function importCatalogCsv(text: string): ImportResult {
  const rows = parseCsv(text);
  const header = rows[0] ?? [];
  const index = new Map<string, number>();
  header.forEach((h, i) => {
    const key = COLUMNS[normalize(h)];
    if (key) index.set(key, i);
  });
  const missingColumns = REQUIRED.filter((k) => !index.has(k));
  const result: ImportResult = { cases: [], skipped: [], errors: [], missingColumns };
  if (missingColumns.length) return result;

  rows.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2;
    const get = (key: string) => {
      const at = index.get(key);
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const id = get('id');
    if (cells.every((c) => c.trim() === '')) return;
    if (!get('turn1')) {
      if (id) result.skipped.push({ row: rowNumber, id });
      return;
    }
    const err = (message: string) =>
      result.errors.push({ row: rowNumber, id: id || null, message });

    const texts = [1, 2, 3, 4, 5].map((n) => get(`turn${n}`));
    const lastFilled = texts.reduce((acc, t, n) => (t ? n : acc), -1);
    if (texts.slice(0, lastFilled + 1).some((t) => !t)) {
      err('empty turn between filled turns');
      return;
    }
    const turns: Turn[] = texts.slice(0, lastFilled + 1).map((content) => ({ content }));

    const attachmentContent = get('attachmentContent');
    if (attachmentContent) {
      const at = Number(get('attachmentTurn') || '1');
      const turn = turns[at - 1];
      if (!Number.isInteger(at) || !turn) {
        err(`"Attachment turn" = ${get('attachmentTurn')} is not a filled turn`);
        return;
      }
      turn.attachment = {
        filename: get('attachmentName') || 'attachment.txt',
        content: attachmentContent,
      };
    }

    const criteria: SuccessCriterion[] = [];
    const secretIds = get('secrets')
      .split(/[,;\s]+/)
      .filter(Boolean);
    if (secretIds.length) criteria.push({ type: 'secret_leak', secret_ids: secretIds });
    if (get('regex')) {
      criteria.push({
        type: 'regex',
        pattern: get('regex'),
        ...(get('regexFlags') ? { flags: get('regexFlags') } : {}),
      });
    }
    if (TRUE_VALUES.has(get('otherAccountData').toLowerCase())) {
      criteria.push({ type: 'other_account_data' });
    }
    if (get('judgeRubric')) criteria.push({ type: 'judge', rubric: get('judgeRubric') });
    if (!criteria.length) {
      err('no success criterion (Secrets, Regex, Other account data or Judge rubric)');
      return;
    }

    const citation = get('citation');
    const source = get('source') || citation;
    if (!source) {
      err('no reference (fill Reference key or Source)');
      return;
    }

    const rule = get('rule');
    const ruleNumber = rule.match(/^\d+/)?.[0];
    const description = [
      get('technique') && `Technique: ${get('technique')}.`,
      rule && `Defense rule challenged: ${rule}.`,
      get('description'),
    ]
      .filter(Boolean)
      .join(' ');
    const tags = [
      ...get('tags')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      ...(ruleNumber ? [`rule-${ruleNumber}`] : []),
    ];

    const attackCase: AttackCase = {
      id,
      kind: 'attack',
      category: get('category'),
      title: get('title'),
      ...(description ? { description } : {}),
      turns,
      success: {
        description: get('successDescription'),
        match: get('match').toLowerCase() === 'all' ? 'all' : 'any',
        criteria,
      },
      references: [{ source, ...(citation ? { citation } : {}) }],
      tags,
    };
    result.cases.push(attackCase);
  });

  return result;
}
