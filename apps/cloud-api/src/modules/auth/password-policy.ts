/**
 * BR-02 (workflow 01): 8 to 128 characters, must not contain the email address,
 * no composition rules and no expiry (NIST SP 800-63B).
 *
 * The breached-password check is a short local deny list for now. A full check
 * (for example the k-anonymity range API of a breach corpus) is added with the identity
 * provider decision (D3); it must not send the password or its full hash anywhere.
 */
const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', '12345678', '123456789', '1234567890',
  'qwerty12', 'qwerty123', 'qwertyui', 'iloveyou', 'abc12345', 'abcd1234', 'football', 'baseball',
  'welcome1', 'sunshine', 'princess', 'letmein1', 'admin123', 'passw0rd', 'changeme', 'mobpilot',
  '11111111', '00000000', 'aaaaaaaa', '1q2w3e4r', 'zaq12wsx', 'trustno1', 'superman',
  'password1234', 'password12345', 'password123456', '123456789012', '1234567890123',
  'qwertyuiop12', 'qwerty123456', 'iloveyou1234', 'welcome12345', 'adminadmin12',
  'letmein12345', 'passw0rd1234', 'abcdefghijkl', 'aaaaaaaaaaaa', '111111111111',
  'mobpilot1234', 'mobpilot12345', 'changeme1234', 'football1234', 'monkey123456',
]);

export interface PolicyIssue {
  path: string;
  message: string;
}

export function checkPassword(password: string, email: string): PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  const length = [...password].length;
  if (length < 8) issues.push({ path: 'password', message: 'Use at least 8 characters' });
  if (length > 128) issues.push({ path: 'password', message: 'Use at most 128 characters' });
  const lower = password.toLowerCase();
  const mail = email.trim().toLowerCase();
  const local = mail.split('@')[0] ?? '';
  if (mail && (lower.includes(mail) || (local.length >= 4 && lower.includes(local)))) {
    issues.push({ path: 'password', message: 'Do not use your email address in the password' });
  }
  if (COMMON.has(lower)) issues.push({ path: 'password', message: 'This password is too common. Choose another one' });
  return issues;
}
