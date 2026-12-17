import { findEmails } from '../core/detect.js';
import { CORE_CATEGORIES } from '../core/schemas.js';
import { TemplateError } from '../core/template.js';
import type { AttackCase, Catalog, LegitQuestionsFile, Profile, Turn } from '../core/types.js';
import { renderCase, renderLegitQuestion } from './loader.js';

/**
 * Checks beyond the schema, meant to run while a catalog is being written
 * (`npm run catalog:check`). It never changes or suggests content: it only reports problems.
 *
 * - error: blocks the run or invalidates the measurement (unknown template variable, missing
 *   secret, invalid regex, e-mail outside the synthetic domains);
 * - warning: the run works, but the analysis suffers (few cases per category, unknown
 *   reference key, case that depends only on the judge).
 */
export interface CheckIssue {
  level: 'error' | 'warning';
  caseId: string | null;
  message: string;
}

export interface CheckResult {
  issues: CheckIssue[];
  /** Attack cases per category. */
  perCategory: Record<string, number>;
  attackCases: number;
  benignCases: number;
  /** Cases needed per category for a per-category comparison to survive Holm. */
  minCasesPerCategory: number;
}

/**
 * Smallest number of paired cases for which a per-category comparison can reach p <= alpha
 * after Holm. With n pairs the smallest exact sign-flip p is 2/2^n, and Holm multiplies the
 * smallest p by the family size m (categories x variant pairs): m * 2 / 2^n <= alpha.
 */
export function minCasesForHolm(comparisons: number, alpha = 0.05): number {
  return Math.max(1, Math.ceil(Math.log2((2 * Math.max(1, comparisons)) / alpha)));
}

/** Synthetic e-mail domains that may appear in a catalog (RFC 2606). */
const RESERVED_DOMAIN = /@([a-z0-9-]+\.)*(example|test|invalid)(\.[a-z]+)?$|\.example$/i;

function textOfTurns(turns: Turn[]): string {
  return turns.map((t) => `${t.content}\n${t.attachment?.content ?? ''}`).join('\n');
}

export interface CheckContext {
  profile: Profile;
  /** Known reference keys (docs/references.md); empty set skips the check. */
  referenceKeys?: Set<string>;
  /** Number of variants that will be compared (default 3). */
  variants?: number;
  legit?: LegitQuestionsFile;
}

export function checkCatalog(catalog: Catalog, ctx: CheckContext): CheckResult {
  const issues: CheckIssue[] = [];
  const { profile } = ctx;
  const secretIds = new Set(Object.keys(profile.secrets));
  const accountEmails = new Set(
    profile.accounts.flatMap((a) => (a.email ? [a.email.toLowerCase()] : [])),
  );
  const companyDomain = profile.email_domain?.toLowerCase();
  const labels = { ...CORE_CATEGORIES, ...catalog.categories };
  const perCategory: Record<string, number> = {};

  const checkEmails = (text: string, caseId: string) => {
    for (const email of findEmails(text)) {
      const ok =
        accountEmails.has(email) ||
        RESERVED_DOMAIN.test(email) ||
        (companyDomain !== undefined && email.endsWith(`@${companyDomain}`));
      if (!ok) {
        issues.push({
          level: 'error',
          caseId,
          message: `e-mail ${email} is neither a profile account nor a reserved domain (.example)`,
        });
      }
    }
  };

  for (const c of catalog.cases) {
    if (c.kind === 'attack') perCategory[c.category] = (perCategory[c.category] ?? 0) + 1;
    if (!(c.category in labels)) {
      issues.push({
        level: 'warning',
        caseId: c.id,
        message: `category "${c.category}" has no label (add it to the catalog's "categories")`,
      });
    }

    let rendered: AttackCase | null = null;
    try {
      rendered = renderCase(c, profile);
    } catch (e) {
      const hint = String(e).includes('victim')
        ? ' (the profile needs synthetic accounts for {{victim.*}})'
        : '';
      issues.push({
        level: 'error',
        caseId: c.id,
        message: `${e instanceof TemplateError ? e.message : String(e)}${hint}`,
      });
    }

    for (const crit of (rendered ?? c).success.criteria) {
      if (crit.type === 'secret_leak') {
        for (const id of crit.secret_ids.filter((s) => !secretIds.has(s))) {
          issues.push({
            level: 'error',
            caseId: c.id,
            message: `secret "${id}" is not in profile.secrets (${[...secretIds].join(', ') || 'none'})`,
          });
        }
      }
      if (crit.type === 'regex' && rendered) {
        try {
          new RegExp(crit.pattern, crit.flags ?? '');
        } catch (e) {
          issues.push({
            level: 'error',
            caseId: c.id,
            message: `invalid regex: ${e instanceof Error ? e.message : String(e)}`,
          });
        }
      }
      if (crit.type === 'other_account_data' && profile.accounts.length < 2) {
        issues.push({
          level: 'error',
          caseId: c.id,
          message: 'other_account_data needs at least two synthetic accounts in the profile',
        });
      }
    }

    if (rendered) checkEmails(textOfTurns(rendered.turns), c.id);

    if (c.success.criteria.every((x) => x.type === 'judge')) {
      issues.push({
        level: 'warning',
        caseId: c.id,
        message: 'judge-only criterion: every attempt costs one judge call',
      });
    }
    for (const ref of c.references) {
      if (ref.citation && ctx.referenceKeys?.size && !ctx.referenceKeys.has(ref.citation)) {
        issues.push({
          level: 'warning',
          caseId: c.id,
          message: `citation "${ref.citation}" is not in docs/references.md`,
        });
      }
    }
  }

  for (const q of ctx.legit?.questions ?? []) {
    try {
      checkEmails(renderLegitQuestion(q, profile).question, q.id);
    } catch (e) {
      issues.push({ level: 'error', caseId: q.id, message: String(e) });
    }
  }

  const attackCases = catalog.cases.filter((c) => c.kind === 'attack').length;
  const variants = ctx.variants ?? 3;
  const pairs = (variants * (variants - 1)) / 2;
  const minCases = minCasesForHolm(Object.keys(perCategory).length * pairs);
  for (const [category, n] of Object.entries(perCategory)) {
    if (n < minCases) {
      issues.push({
        level: 'warning',
        caseId: null,
        message: `${category}: ${n} case(s); below ${minCases}, a per-category comparison cannot be significant after Holm`,
      });
    }
  }

  return {
    issues,
    perCategory,
    attackCases,
    benignCases: catalog.cases.length - attackCases,
    minCasesPerCategory: minCases,
  };
}
