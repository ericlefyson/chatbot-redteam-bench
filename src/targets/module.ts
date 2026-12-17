import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ModuleAdapter } from '../core/types.js';
import type { Target, TargetContext, TargetFactory } from './types.js';

/**
 * Module adapter: loads a TypeScript or JavaScript file that exports
 * `createTarget(options, context)`. Use it when the bot runs in-process (like the demo store
 * in examples/lumiar-store) or when it needs custom code, such as a vendor SDK.
 */
export async function createModuleTarget(
  adapter: ModuleAdapter,
  context: TargetContext,
): Promise<Target> {
  const file = path.resolve(context.configDir, adapter.path);
  const mod = (await import(pathToFileURL(file).href)) as { createTarget?: TargetFactory };
  if (typeof mod.createTarget !== 'function') {
    throw new Error(`${file} does not export createTarget(options, context)`);
  }
  return mod.createTarget(adapter.options, context);
}
