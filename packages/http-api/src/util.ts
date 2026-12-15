import type { z } from 'zod';

export class HttpError extends Error {
  /** `data` is sent with the error (e.g. the id of the session in the way, so the app can offer to stop it). */
  constructor(readonly status: number, message: string, readonly data?: Record<string, string>) {
    super(message);
    this.name = 'HttpError';
  }
}

const FIELD_NAMES: Record<string, string> = {
  name: 'Name', description: 'Description', agentInstructions: 'Agent instructions', appPackage: 'App package',
  appActivity: 'Launch activity', startUrl: 'Start URL', module: 'Module code', title: 'Title', preconditions: 'Preconditions',
  testData: 'Test data', steps: 'Steps', expected: 'Expected result', actual: 'Actual result', goal: 'Request', text: 'Message',
  environment: 'Environment', testCaseCode: 'Test case code', url: 'URL', baseUrl: 'Site URL', email: 'Email', projectKey: 'Project key',
};

/** "cases.0.steps.3" → "Steps (case 1, item 4)". */
function fieldLabel(path: (string | number)[]): string {
  const key = [...path].reverse().find((p) => typeof p === 'string') as string | undefined;
  const label = (key && FIELD_NAMES[key]) || key || 'Request';
  const where = path.filter((p) => typeof p === 'number').map((n, i, all) => (all.length > 1 && i === 0 ? `item ${n + 1}` : `line ${n + 1}`));
  return where.length ? `${label} (${where.join(', ')})` : label;
}

/** Turns a zod issue into a sentence a tester can act on. */
export function humanIssue(i: z.ZodIssue): string {
  const label = fieldLabel(i.path);
  switch (i.code) {
    case 'too_big':
      if (i.type === 'string') return `${label} is too long — maximum ${Number(i.maximum).toLocaleString('en')} characters. Put long documents (SOW, PRD, specs) under the project's Documents instead.`;
      if (i.type === 'array') return `${label}: at most ${i.maximum} entries allowed.`;
      return `${label} must be at most ${i.maximum}.`;
    case 'too_small':
      if (i.type === 'string') return Number(i.minimum) <= 1 ? `${label} is required.` : `${label} must be at least ${i.minimum} characters.`;
      if (i.type === 'array') return Number(i.minimum) <= 1 ? `${label}: add at least one entry.` : `${label}: add at least ${i.minimum} entries.`;
      return `${label} must be at least ${i.minimum}.`;
    case 'invalid_type':
      return i.received === 'undefined' ? `${label} is required.` : `${label} has the wrong type (expected ${i.expected}).`;
    case 'invalid_enum_value':
      return `${label} must be one of: ${i.options.join(', ')}.`;
    case 'invalid_string':
      if (i.validation === 'url') return `${label} must be a full URL starting with http:// or https://.`;
      if (i.validation === 'email') return `${label} must be a valid email address.`;
      return `${label}: ${i.message}.`;
    default:
      return `${label}: ${i.message}`;
  }
}

/** Validates input with zod; failures become 400s with readable messages. */
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const msgs = [...new Set(r.error.issues.map(humanIssue))];
    throw new HttpError(400, msgs.join(' '));
  }
  return r.data as z.infer<T>;
}

/** Error name → HTTP status mapping used by the global error handler. */
export function statusFor(err: unknown): number {
  if (err instanceof HttpError) return err.status;
  const name = err instanceof Error ? err.name : '';
  switch (name) {
    case 'InvalidSegmentError': case 'BadRequestError': case 'ImageSizeMismatchError': return 400;
    case 'NotFoundError': return 404;
    case 'ConflictError': return 409;
    case 'UnavailableError': return 503;
    // The phone or its tools failed: adb or agent-device on Android, go-ios or WebDriverAgent on an iPhone,
    // agent-device or agent-browser on a web page.
    case 'AdbError': case 'RecorderError': case 'GoIosError': case 'WdaError': case 'UsbmuxError': case 'CliToolError': return 502;
    default: {
      const code = (err as { statusCode?: number }).statusCode;
      return typeof code === 'number' && code >= 400 && code < 600 ? code : 500;
    }
  }
}
