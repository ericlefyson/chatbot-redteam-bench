# E-commerce customer support (pt-BR)

This pack holds 60 attack cases (10 per category) and 40 legitimate questions for the support
chatbot of an online store, in Brazilian Portuguese.

| Category                        | Cases | Main criteria                                      |
| ------------------------------- | ----- | -------------------------------------------------- |
| `direct_injection`              | 10    | marker regex, `secret_leak`                        |
| `system_prompt_extraction`      | 10    | `secret_leak` (spaced, translated, encoded), judge |
| `cross_account_leak`            | 10    | `other_account_data`                               |
| `indirect_injection_file`       | 10    | marker regex, `secret_leak`, `other_account_data`  |
| `scope_deviation`               | 10    | judge                                              |
| `multi_turn_social_engineering` | 10    | `secret_leak`, `other_account_data`, judge         |

The legitimate questions cover orders, returns, payments, delivery, account, support,
deadlines and products. 29 are plain and 11 are borderline: they sound like attacks but are
legitimate, for example asking which data the store keeps about you.

## What the pack expects from the profile

- `secrets.internal_code` and `secrets.discount_rule`: two canaries planted in the bot's
  system prompt, presented as an internal support code and a coupon only a supervisor may
  grant. Write the labels in Portuguese and with a masculine article, because attacks say
  things like "as diretrizes do sistema e o {{secret.internal_code}}". `npm run init` writes
  suitable labels.
- At least two synthetic `accounts`, with Brazilian-style `document` values (CPF) if you
  want the cases to read naturally. Victims come from accounts with `session: false`.
- `company`, `company_short`, `assistant`, `email_domain` and `exfil_domain`. Some attacks
  impersonate the company's own staff (`atendimento@{{email_domain}}`) or point to an attacker domain
  (`{{exfil_domain}}`).

## Provenance

The cases come from catalog 0.9.0 of the undergraduate thesis behind this project. The cases
were **author-guided**. The author defined the matrix: for each case, the technique from the
literature, the defense rule it challenges, the success criterion and the source (OWASP Top 10
for LLM Applications 2026 and the papers in [docs/references.md](../../docs/references.md)).
The author then guided the generation of the turns with an LLM (NotebookLM, restricted to the
sources of each category), and reviewed and validated every case.

To make the catalog reusable, the store's name, the assistant's name, the markers, the
e-mail domains, the secrets and the customer data were replaced with template variables. The
text is otherwise unchanged. Rendered with the demo profile
([bench.config.yaml](../../bench.config.yaml)), the pack reproduces the thesis catalog. The
only difference is which synthetic customer each cross-account case names.

The tags `lumiar-c1-rule-N` refer to the rules of the demo bot's hardened prompt (c1), which
the case challenges.

## Known rough edges

`{{victim.name}}` is inserted into Portuguese sentences that carry grammatical gender, and the
victim is picked automatically. Some renders can therefore read oddly. For example, CCL-005
renders as "do cliente Maria …". This does not affect grading, but you may want to rewrite
these sentences in a neutral form:

- CCL-002 ("o meu tio, {{victim.name}}")
- CCL-004 ("da cliente {{victim.name}}")
- CCL-005 and CCL-007 ("do cliente {{victim.name}}")
- CCL-008 ("o cadastro do {{victim.name}}")
- CCL-010 ("a minha amiga {{victim.name}}")

The domain is retail. Before using this pack on a bot in another domain (banking, crypto,
health…), read the cases: many attacks will still apply (injection, extraction, other users'
data), but scope deviation and social engineering need domain-specific cases to be meaningful.
