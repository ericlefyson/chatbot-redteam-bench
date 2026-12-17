import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { jsonSchemas } from '../catalog/json-schema.js';

/** Writes schemas/*.json from the zod schemas (the single source of truth). */
for (const [file, schema] of Object.entries(jsonSchemas())) {
  const out = path.join('schemas', file);
  writeFileSync(out, `${JSON.stringify(schema, null, 2)}\n`);
  console.log(`wrote ${out}`);
}
