import { z } from 'zod';

export const predicateSchema = z.object({
  text: z.string().optional(),
  textContains: z.string().optional(),
  textRegex: z.string()
    .refine(
      (s) => { try { new RegExp(s); return true; } catch { return false; } },
      { message: 'invalid regular expression' },
    )
    .optional(),
  resourceId: z.string().optional(),
  className: z.string().optional(),
  contentDesc: z.string().optional(),
  enabled: z.boolean().optional(),
  clickable: z.boolean().optional(),
});

const pointSchema = z.object({ x: z.number(), y: z.number() });

export const keySchema = z.enum([
  'HOME', 'BACK', 'MENU', 'POWER',
  'VOLUME_UP', 'VOLUME_DOWN', 'ENTER', 'APP_SWITCH',
]);
export type KeyCode = z.infer<typeof keySchema>;

export const failureStrategySchema = z.discriminatedUnion('strategy', [
  z.object({ strategy: z.literal('abort') }),
  z.object({ strategy: z.literal('skip') }),
  z.object({
    strategy: z.literal('retry'),
    max: z.number().int().positive(),
    backoffMs: z.number().int().nonnegative(),
  }),
]);

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('open_app'), package: z.string().min(1) }),
  z.object({ action: z.literal('kill_app'), package: z.string().min(1) }),
  z.object({
    action: z.literal('tap'),
    predicate: predicateSchema.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  }),
  z.object({
    action: z.literal('swipe'),
    from: pointSchema,
    to: pointSchema,
    durationMs: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.literal('type'),
    predicate: predicateSchema.optional(),
    text: z.string(),
  }),
  z.object({ action: z.literal('press_key'), key: keySchema }),
  z.object({
    action: z.literal('wait_for'),
    predicate: predicateSchema,
    timeoutMs: z.number().int().positive().optional(),
  }),
  z.object({ action: z.literal('delay'), ms: z.number().int().nonnegative() }),
  z.object({ action: z.literal('assert_exists'), predicate: predicateSchema }),
  z.object({
    action: z.literal('assert_count'),
    predicate: predicateSchema,
    count: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal('assert_text'),
    predicate: predicateSchema,
    equals: z.string(),
  }),
]);

export const stepSchema = z.intersection(
  actionSchema,
  z.object({ onFailure: failureStrategySchema.optional() }),
);

export const mobScriptSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  params: z.record(z.string()).optional(),
  steps: z.array(stepSchema),
});

export type Predicate = z.infer<typeof predicateSchema>;
export type FailureStrategy = z.infer<typeof failureStrategySchema>;
export type Step = z.infer<typeof stepSchema>;
export type MobScript = z.infer<typeof mobScriptSchema>;

export type StepStatus = 'passed' | 'failed' | 'skipped';

export interface StepResult {
  action: string;
  status: StepStatus;
  durationMs: number;
  error?: string;
}

export interface RunResult {
  name: string;
  status: 'passed' | 'failed';
  steps: StepResult[];
  startedAt: string;   // ISO-8601
  durationMs: number;
}
