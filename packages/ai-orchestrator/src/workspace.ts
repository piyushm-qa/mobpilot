import { mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { SKILLS, WORKSPACE_CLAUDE_MD, skillFile } from './skills';

async function writeIfChanged(path: string, content: string): Promise<void> {
  try {
    if ((await readFile(path, 'utf8')) === content) return;
  } catch { /* missing */ }
  await writeFile(path, content, 'utf8');
}

/**
 * Provisions the agent's working directory with MobPilot's bundled skills.
 * Idempotent; removes skills that are no longer shipped so stale guidance
 * never lingers after an upgrade.
 */
export async function ensureAgentWorkspace(dir: string): Promise<void> {
  const skillsDir = join(dir, '.claude', 'skills');
  await mkdir(skillsDir, { recursive: true });
  await writeIfChanged(join(dir, 'CLAUDE.md'), WORKSPACE_CLAUDE_MD);
  const shipped = new Set(SKILLS.map((s) => s.name));
  for (const name of await readdir(skillsDir).catch(() => [] as string[])) {
    if (!shipped.has(name)) await rm(join(skillsDir, name), { recursive: true, force: true });
  }
  for (const s of SKILLS) {
    await mkdir(join(skillsDir, s.name), { recursive: true });
    await writeIfChanged(join(skillsDir, s.name, 'SKILL.md'), skillFile(s));
  }
}
