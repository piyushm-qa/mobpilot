import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GUIDES_DIR, MOBPILOT_GUIDE, QA_PLAYBOOK, WORKSPACE_CLAUDE_MD, guideIndex, mobpilotGuide } from './skills';

async function writeIfChanged(path: string, content: string): Promise<void> {
  try {
    if ((await readFile(path, 'utf8')) === content) return;
  } catch { /* missing */ }
  await writeFile(path, content, 'utf8');
}

/** The shipped QA playbook without its skill frontmatter; undefined when it is not shipped. */
async function readPlaybook(skillsDir: string | undefined): Promise<string | undefined> {
  if (!skillsDir) return undefined;
  const raw = await readFile(join(skillsDir, 'qa-playbook', 'SKILL.md'), 'utf8').catch(() => undefined);
  return raw?.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n+/, '');
}

/**
 * Provisions the agent's working directory: the MobPilot guide, the QA playbook shipped with
 * the app (`extraSkillsDir`) and a CLAUDE.md that indexes both by line number. Idempotent.
 * Skill folders from older versions are removed so their descriptions are no longer loaded.
 * Returns the index, for an agent that reads no CLAUDE.md.
 */
export async function ensureAgentWorkspace(dir: string, extraSkillsDir?: string): Promise<{ guideIndex: string }> {
  const guides = join(dir, GUIDES_DIR);
  await mkdir(guides, { recursive: true });
  await rm(join(dir, '.claude', 'skills'), { recursive: true, force: true });
  const mobpilot = mobpilotGuide();
  await writeIfChanged(join(guides, MOBPILOT_GUIDE), mobpilot);
  const playbook = await readPlaybook(extraSkillsDir);
  if (playbook) await writeIfChanged(join(guides, QA_PLAYBOOK), playbook);
  else await rm(join(guides, QA_PLAYBOOK), { force: true });
  const index = guideIndex(mobpilot, playbook);
  await writeIfChanged(join(dir, 'CLAUDE.md'), `${WORKSPACE_CLAUDE_MD}\n${index}`);
  return { guideIndex: index };
}
