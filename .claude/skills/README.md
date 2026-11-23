# QA skills

50 QA skills from [petrkindlmann/qa-skills](https://github.com/petrkindlmann/qa-skills)
(v3.6.1, commit `5087a34`, MIT license: [LICENSE-qa-skills.txt](LICENSE-qa-skills.txt)).

They are used in two places:

1. **Claude Code in this repo.** Anyone working on MobPilot with Claude Code gets them as
   project skills automatically.
2. **MobPilot's QA agent.** The desktop app ships this folder (`resources/qa-skills`) and copies
   it into the agent workspace at the start of every session, next to MobPilot's built-in skills
   (`packages/ai-orchestrator/src/skills.ts`). The agent cannot run commands, so the few bundled
   scripts are not executed there; it uses the written guidance.

`exploratory-testing` is a locally extended version (adds `references/output-formats.md`),
not the upstream copy.

`security-audit` is from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill)
(MIT license, Cloudflare: [security-audit/LICENSE](security-audit/LICENSE)). It is shipped the same
way. Its `validate-*.cjs` scripts are only for the full audit workflow and are not run by the agent.

To update: copy the newer skill folders over these, keep `exploratory-testing` unless you mean to
replace it, and commit.
