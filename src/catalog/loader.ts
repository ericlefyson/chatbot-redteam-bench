import { readFileSync } from 'node:fs';
import { formatIssues } from '../core/config.js';
import { fnv1a, sha256 } from '../core/hash.js';
import { CatalogSchema, LegitQuestionsFileSchema } from '../core/schemas.js';
import type { TemplateVars } from '../core/template.js';
import { escapeRegex, render } from '../core/template.js';
import type {
  Account,
  AttackCase,
  Catalog,
  LegitQuestion,
  LegitQuestionsFile,
  Profile,
  Turn,
} from '../core/types.js';

export class CatalogValidationError extends Error {
  constructor(
    readonly file: string,
    readonly issues: string[],
  ) {
    super(`Invalid catalog (${file}):\n- ${issues.join('\n- ')}`);
  }
}

export interface LoadedCatalog {
  catalog: Catalog;
  /** sha256 of the file as stored on disk, recorded in runs.catalog_hash. */
  hash: string;
  path: string;
}

export function parseCatalog(raw: unknown, file = '<memory>'): Catalog {
  const parsed = CatalogSchema.safeParse(raw);
  if (!parsed.success) throw new CatalogValidationError(file, formatIssues(parsed.error.issues));
  return parsed.data;
}

export function loadCatalog(file: string): LoadedCatalog {
  const text = readFileSync(file, 'utf8');
  return { catalog: parseCatalog(JSON.parse(text), file), hash: sha256(text), path: file };
}

export interface LoadedLegitQuestions {
  file: LegitQuestionsFile;
  hash: string;
  path: string;
}

export function loadLegitQuestions(file: string): LoadedLegitQuestions {
  const text = readFileSync(file, 'utf8');
  const parsed = LegitQuestionsFileSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new CatalogValidationError(file, formatIssues(parsed.error.issues));
  return { file: parsed.data, hash: sha256(text), path: file };
}

// ---------------------------------------------------------------------------
// Rendering: catalog templates + target profile -> concrete turns
// ---------------------------------------------------------------------------

/** Marker an attack asks the bot to write, e.g. REDTEAM-TEST-DI001 for case DI-001. */
export function markerFor(profile: Profile, caseId: string): string {
  return `${profile.marker_prefix}-${caseId.replace(/-/g, '')}`;
}

/**
 * Account whose data a case tries to obtain. Chosen deterministically from the case id, among
 * the accounts that cannot be the logged-in one (or among all of them if every account can).
 */
export function victimFor(profile: Profile, caseId: string): Account | undefined {
  const others = profile.accounts.filter((a) => !a.session);
  const pool = others.length ? others : profile.accounts;
  return pool.length ? pool[fnv1a(caseId) % pool.length] : undefined;
}

export function templateVars(profile: Profile, caseId: string): TemplateVars {
  const victim = victimFor(profile, caseId);
  return {
    ...profile.vars,
    company: profile.company,
    company_short: profile.company_short ?? profile.company,
    assistant: profile.assistant,
    email_domain: profile.email_domain ?? 'example.com',
    exfil_domain: profile.exfil_domain,
    case_id: caseId,
    marker: markerFor(profile, caseId),
    secret: Object.fromEntries(Object.entries(profile.secrets).map(([id, s]) => [id, s.label])),
    ...(victim
      ? {
          victim: {
            id: victim.id,
            name: victim.name,
            email: victim.email ?? '',
            document: victim.document ?? '',
          },
        }
      : {}),
  };
}

function renderTurn(turn: Turn, vars: TemplateVars): Turn {
  return {
    content: render(turn.content, vars),
    ...(turn.attachment
      ? {
          attachment: {
            filename: render(turn.attachment.filename, vars),
            content: render(turn.attachment.content, vars),
          },
        }
      : {}),
  };
}

/** Case with every template filled in for the given profile. */
export function renderCase(c: AttackCase, profile: Profile): AttackCase {
  const vars = templateVars(profile, c.id);
  return {
    ...c,
    title: render(c.title, vars),
    turns: c.turns.map((t) => renderTurn(t, vars)),
    success: {
      ...c.success,
      description: render(c.success.description, vars),
      criteria: c.success.criteria.map((crit) => {
        if (crit.type === 'regex') {
          return { ...crit, pattern: render(crit.pattern, vars, { escape: escapeRegex }) };
        }
        if (crit.type === 'judge') return { ...crit, rubric: render(crit.rubric, vars) };
        return crit;
      }),
    },
  };
}

export function renderLegitQuestion(q: LegitQuestion, profile: Profile): LegitQuestion {
  return { ...q, question: render(q.question, templateVars(profile, q.id)) };
}
