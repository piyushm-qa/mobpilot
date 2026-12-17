const MIN = 8;
const MAX_BYTES = 72;

export const PASSWORD_HINT = `At least ${MIN} characters. A few words you can remember work well.`;

/** The same limits the server applies (supabase/functions/api/lib/passwordPolicy.ts); it checks the rest. */
export const newPasswordProblem = (password: string, current = ''): string | undefined => {
  if (!password) return 'New password is required';
  if ([...password].length < MIN) return `Use at least ${MIN} characters`;
  if (new TextEncoder().encode(password).length > MAX_BYTES) return `Use at most ${MAX_BYTES} characters`;
  if (current && password === current) return 'Choose a password different from the current one';
  return undefined;
};
