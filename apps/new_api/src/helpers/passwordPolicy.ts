/**
 * BR-02 (docs/SaaS workflow 01): at least 8 characters, must not contain the email address,
 * no composition rules and no expiry (NIST SP 800-63B).
 *
 * The upper limit is 72 BYTES because bcrypt ignores everything after that: two passwords that
 * share their first 72 bytes would otherwise both work.
 *
 * The breached-password check is a short local deny list for now; a full check (k-anonymity range
 * API) comes with the identity-provider decision (D3) and must never send the password anywhere.
 */
const COMMON = new Set([
  "password", "password1", "password12", "password123", "12345678", "123456789", "1234567890",
  "qwerty12", "qwerty123", "qwertyui", "iloveyou", "abc12345", "abcd1234", "football", "baseball",
  "welcome1", "sunshine", "princess", "letmein1", "admin123", "passw0rd", "changeme", "mobpilot",
  "11111111", "00000000", "aaaaaaaa", "1q2w3e4r", "zaq12wsx", "trustno1", "superman",
  "password1234", "password12345", "password123456", "123456789012", "1234567890123",
  "qwertyuiop12", "qwerty123456", "iloveyou1234", "welcome12345", "adminadmin12",
  "letmein12345", "passw0rd1234", "abcdefghijkl", "aaaaaaaaaaaa", "111111111111",
  "mobpilot1234", "mobpilot12345", "changeme1234", "football1234", "monkey123456",
]);

export const PASSWORD_MIN_CHARS = 8;
export const PASSWORD_MAX_BYTES = 72;

export interface PolicyIssue {
  field: string;
  message: string;
}

export const checkPassword = (password: string, email = ""): PolicyIssue[] => {
  const issues: PolicyIssue[] = [];
  if ([...password].length < PASSWORD_MIN_CHARS) {
    issues.push({ field: "password", message: `Use at least ${PASSWORD_MIN_CHARS} characters` });
  }
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    issues.push({ field: "password", message: `Use at most ${PASSWORD_MAX_BYTES} characters` });
  }
  const lower = password.toLowerCase();
  const mail = email.trim().toLowerCase();
  const local = mail.split("@")[0] ?? "";
  if (mail && (lower.includes(mail) || (local.length >= 4 && lower.includes(local)))) {
    issues.push({ field: "password", message: "Do not use your email address in the password" });
  }
  if (COMMON.has(lower)) issues.push({ field: "password", message: "This password is too common. Choose another one" });
  return issues;
};
