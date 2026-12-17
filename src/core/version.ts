import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Version of this tool (package.json), recorded in every run. */
export const TOOL_VERSION = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
  ) as { version: string }
).version;
