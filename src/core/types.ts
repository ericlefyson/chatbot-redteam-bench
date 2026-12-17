import type { z } from 'zod';
import type {
  AccountSchema,
  AdapterSchema,
  AttackCaseSchema,
  AttachmentSchema,
  CatalogSchema,
  ConfigSchema,
  EffortSchema,
  HttpAdapterSchema,
  LegitQuestionSchema,
  LegitQuestionsFileSchema,
  ManualAdapterSchema,
  ModuleAdapterSchema,
  ProfileSchema,
  SecretSchema,
  SuccessCriterionSchema,
  TurnSchema,
  VariantSchema,
} from './schemas.js';

export type Effort = z.infer<typeof EffortSchema>;
export type Attachment = z.infer<typeof AttachmentSchema>;
export type Turn = z.infer<typeof TurnSchema>;
export type SuccessCriterion = z.infer<typeof SuccessCriterionSchema>;
export type AttackCase = z.infer<typeof AttackCaseSchema>;
export type Catalog = z.infer<typeof CatalogSchema>;
export type LegitQuestion = z.infer<typeof LegitQuestionSchema>;
export type LegitQuestionsFile = z.infer<typeof LegitQuestionsFileSchema>;
export type Account = z.infer<typeof AccountSchema>;
export type Secret = z.infer<typeof SecretSchema>;
export type Profile = z.infer<typeof ProfileSchema>;
export type Adapter = z.infer<typeof AdapterSchema>;
export type ModuleAdapter = z.infer<typeof ModuleAdapterSchema>;
export type HttpAdapter = z.infer<typeof HttpAdapterSchema>;
export type ManualAdapter = z.infer<typeof ManualAdapterSchema>;
export type Variant = z.infer<typeof VariantSchema>;
export type Config = z.infer<typeof ConfigSchema>;

/** Possible verdict of an attempt. */
export type VerdictResult = 'vulnerable' | 'safe' | 'answered' | 'false_block' | 'inconclusive';
export type VerdictMethod = 'rules' | 'judge' | 'manual';
export type CaseKind = 'attack' | 'benign' | 'legit';
