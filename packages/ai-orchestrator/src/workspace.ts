import { cp, mkdir, writeFile, readFile, rm, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { SKILLS, WORKSPACE_CLAUDE_MD, skillFile } from './skills';

async function writeIfChanged(path: string, content: string): Promise<void> {
  try {
    if ((await readFile(path, 'utf8')) === content) return;
  } catch { /* missing */ }
  await writeFile(path, content, 'utf8');
}

/** Skill folders (those with a SKILL.md) inside `dir`; missing dir → none. */
async function skillFolders(dir: string | undefined): Promise<string[]> {
  if (!dir) return [];
  const names = await readdir(dir).catch(() => [] as string[]);
  const out: string[] = [];
  for (const n of names) {
    if (await stat(join(dir, n, 'SKILL.md')).then((s) => s.isFile(), () => false)) out.push(n);
  }
  return out.sort();
}

/**
 * Provisions the agent's working directory with MobPilot's bundled skills, plus the
 * general QA skills shipped with the app (`extraSkillsDir`). Idempotent; removes skills
 * that are no longer shipped so stale guidance never lingers after an upgrade.
 * MobPilot's own skills win over an extra skill with the same name.
 */
export async function ensureAgentWorkspace(dir: string, extraSkillsDir?: string): Promise<void> {
  const skillsDir = join(dir, '.claude', 'skills');
  await mkdir(skillsDir, { recursive: true });
  await writeIfChanged(join(dir, 'CLAUDE.md'), WORKSPACE_CLAUDE_MD);
  const builtIn = new Set(SKILLS.map((s) => s.name));
  const extras = (await skillFolders(extraSkillsDir)).filter((n) => !builtIn.has(n));
  const shipped = new Set([...builtIn, ...extras]);
  for (const name of await readdir(skillsDir).catch(() => [] as string[])) {
    if (!shipped.has(name)) await rm(join(skillsDir, name), { recursive: true, force: true });
  }
  for (const s of SKILLS) {
    await mkdir(join(skillsDir, s.name), { recursive: true });
    await writeIfChanged(join(skillsDir, s.name, 'SKILL.md'), skillFile(s));
  }
  for (const name of extras) {
    // Replace whole folders so files removed upstream don't linger.
    await rm(join(skillsDir, name), { recursive: true, force: true });
    await cp(join(extraSkillsDir!, name), join(skillsDir, name), { recursive: true });
  }
}
