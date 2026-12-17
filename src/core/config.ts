import { readFileSync } from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { ConfigSchema } from './schemas.js';
import type { Config, Variant } from './types.js';

export interface LoadedConfig {
  config: Config;
  /** Absolute path of the config file. */
  file: string;
  /** Directory that relative paths in the config are resolved against. */
  dir: string;
}

export const DEFAULT_CONFIG = 'bench.config.yaml';

export class ConfigError extends Error {}

/** Formats zod issues as "path: message" lines. */
export function formatIssues(issues: { path: PropertyKey[]; message: string }[]): string[] {
  return issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
}

/** Replaces ${env:NAME} with the environment variable (for tokens in headers and URLs). */
export function interpolateEnv(text: string, env: NodeJS.ProcessEnv = process.env): string {
  return text.replace(/\$\{env:([A-Z0-9_]+)\}/g, (_, name: string) => {
    const value = env[name];
    if (value === undefined) throw new ConfigError(`environment variable ${name} is not set`);
    return value;
  });
}

export function loadConfig(file = DEFAULT_CONFIG): LoadedConfig {
  const abs = path.resolve(file);
  let raw: unknown;
  try {
    raw = YAML.parse(readFileSync(abs, 'utf8'));
  } catch (error) {
    throw new ConfigError(
      `Could not read ${abs}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(
      `Invalid config (${abs}):\n- ${formatIssues(parsed.error.issues).join('\n- ')}`,
    );
  }
  return { config: parsed.data, file: abs, dir: path.dirname(abs) };
}

export function resolvePath(loaded: LoadedConfig, relative: string): string {
  return path.resolve(loaded.dir, relative);
}

export function getVariant(loaded: LoadedConfig, id: string | undefined): Variant {
  const { variants } = loaded.config;
  if (!id) {
    if (variants.length === 1) return variants[0] as Variant;
    throw new ConfigError(
      `Choose a variant with --variant (${variants.map((v) => v.id).join(', ')})`,
    );
  }
  const variant = variants.find((v) => v.id === id);
  if (!variant) {
    throw new ConfigError(`Unknown variant "${id}" (${variants.map((v) => v.id).join(', ')})`);
  }
  return variant;
}
