import { Readable } from "stream";
import { createSuperAdmin } from "../src/scripts/adminCreate";
import { db } from "../src/models";
import { PASSWORD, expectEnvelope, makeApp, uniqueEmail } from "./helpers/api";
import { adminSignin } from "./helpers/admin";

/**
 * `npm run admin:create` with the password piped in (install scripts do this): the first line of
 * stdin is the password. The script closes the database when it ends, which the suite must not do.
 */

const models = require("../src/models");
const app = makeApp();
const realStdin = Object.getOwnPropertyDescriptor(process, "stdin")!;

const pipeIn = (text: string) => Object.defineProperty(process, "stdin", { value: Readable.from([text]), configurable: true });

beforeEach(() => {
  jest.spyOn(models, "closeConnectionDB").mockResolvedValue(undefined);
});

afterEach(() => {
  Object.defineProperty(process, "stdin", realStdin);
  jest.restoreAllMocks();
});

const run = (email: string, extra: Record<string, string> = {}) => {
  const logs: string[] = [];
  const flags: Record<string, string> = { email, "first-name": "Priya", "last-name": "Shah", ...extra };
  return createSuperAdmin((name: string) => flags[name], (m: string) => logs.push(m)).then((code) => ({ code, logs }));
};

describe("npm run admin:create with piped input", () => {
  it("reads the password from the first line, and the new super admin can sign in to the panel", async () => {
    const email = uniqueEmail("cli");
    pipeIn(`${PASSWORD}\n`);
    const { code, logs } = await run(email);
    expect(logs.join("\n")).not.toMatch(/Password:/);
    expect(code).toBe(0);
    const data = expectEnvelope(await adminSignin(app, email), 200);
    expect(data.access_token).toBeTruthy();
  });

  it("refuses a password that breaks the rules, and creates nothing", async () => {
    const email = uniqueEmail("cli");
    pipeIn("short\n");
    const { code, logs } = await run(email);
    expect(code).toBe(1);
    expect(logs).toContain("Password: Use at least 8 characters");
    expect(await db.User.count({ where: { email_normalized: email } })).toBe(0);
  });
});
