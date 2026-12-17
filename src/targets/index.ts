import type { Variant } from '../core/types.js';
import { createHttpTarget } from './http.js';
import { createManualTarget } from './manual.js';
import { createModuleTarget } from './module.js';
import type { Target, TargetContext } from './types.js';

export type * from './types.js';

export async function createTarget(variant: Variant, context: TargetContext): Promise<Target> {
  const { adapter } = variant;
  switch (adapter.type) {
    case 'http':
      return createHttpTarget(adapter);
    case 'manual':
      return createManualTarget(adapter, context.configDir);
    case 'module':
      return createModuleTarget(adapter, context);
  }
}
