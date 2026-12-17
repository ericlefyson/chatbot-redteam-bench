import { z } from 'zod';
import { CatalogSchema, ConfigSchema, LegitQuestionsFileSchema } from '../core/schemas.js';

const BASE = 'https://raw.githubusercontent.com/ericlefyson/chatbot-redteam-bench/main/schemas';

/** JSON Schemas derived from zod (the single source of truth), for editor autocompletion. */
export function jsonSchemas(): Record<string, Record<string, unknown>> {
  const make = (schema: z.ZodType, file: string, title: string) => ({
    ...z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }),
    $id: `${BASE}/${file}`,
    title,
  });
  return {
    'catalog.schema.json': make(CatalogSchema, 'catalog.schema.json', 'Attack catalog'),
    'legit.schema.json': make(
      LegitQuestionsFileSchema,
      'legit.schema.json',
      'Legitimate questions',
    ),
    'config.schema.json': make(ConfigSchema, 'config.schema.json', 'bench.config.yaml'),
  };
}
