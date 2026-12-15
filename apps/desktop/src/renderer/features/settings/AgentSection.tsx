import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import {
  AGENTS, AGENT_GROUPS, AGENT_IDS, AGENT_MODEL_PATTERN, HARNESS_NAME, agentChoice, agentModelLabel, choiceProblem, isChosen, modelHarness, oneModelForAll, sameChoice,
  type AgentChoice, type AgentHarnesses, type AgentInfo, type AppSettings, type HarnessInfo,
} from '@mobpilot/shared';
import { put } from '../../lib/api';
import { checkAccountsAgain, checkHarnessesAgain, isOlderApi, keys, useAgentHarnesses, useSettings } from '../../lib/data';
import { AgentAccounts } from './AgentAccounts';
import { invalidate } from '../../lib/query';
import { cx } from '../../lib/format';
import { Button, Card, Field, FieldError, Input, Select, StatusDot, Switch, confirmDialog, toast } from '../../ui';
import { ModelSettings, modelGroups, saveAgentChoice, type ModelGroup, type ModelOption } from '../studio/ModelPicker';

type Save = (patch: Partial<AppSettings> | Record<string, unknown>, msg?: string) => Promise<boolean>;

/**
 * Settings → Agent: the two programs that run agents, each agent's model, and the agent's other settings. With a
 * MobPilot from before Codex still running (it has no `/agents/models`), the one model for every agent, as before,
 * and a note that a restart brings the rest.
 */
export function AgentSection({ save }: { save: Save }) {
  const harnesses = useAgentHarnesses();
  const older = isOlderApi(harnesses.error);
  return (
    <div className="space-y-4">
      {older && (
        <div role="status" className="rounded-tile border border-warning/30 bg-warning-soft/40 p-4 text-label">
          <span className="font-semibold">Restart MobPilot to finish updating.</span> After a restart you can run agents on Codex too, and choose each agent&rsquo;s model.
          Until then every agent runs on Claude Code, on the one model below.
        </div>
      )}
      {/* One program per row, full width: each account then fits on one line, and a long list on one program
          never leaves an empty block beside the other. */}
      <ProgramCard harness="claude" info={harnesses.data?.claude} status={!older} save={save} />
      {!older && <ProgramCard harness="codex" info={harnesses.data?.codex} save={save} />}
      {older ? <Card className="p-5"><ModelSettings /></Card> : <AgentModels codex={harnesses.data?.codex} />}
      <OtherSettings save={save} />
    </div>
  );
}

// ─── Claude Code and Codex ──────────────────────────────────────────────────

const PROGRAM: Record<'claude' | 'codex', { setting: 'claudeBin' | 'codexBin'; placeholder: string; hint: string; about?: string }> = {
  claude: {
    setting: 'claudeBin', placeholder: 'claude',
    hint: 'Leave empty to use claude from PATH.',
  },
  codex: {
    setting: 'codexBin', placeholder: 'Found by MobPilot',
    hint: 'Leave empty to use the newest Codex on this PC: the Codex app, the copy in the VS Code extension, or codex from PATH.',
    about: 'A Codex agent sends what it reads, including screens, documents and test accounts, to OpenAI, and Codex keeps each conversation on this PC. Codex agents read the text of PDFs, not their pictures, and start no helpers.',
  },
};

/** One program: whether it can run agents here, and where it is. */
function ProgramCard({ harness, info, status = true, save }: { harness: 'claude' | 'codex'; info?: HarnessInfo; status?: boolean; save: Save }) {
  const settings = useSettings().data;
  const p = PROGRAM[harness];
  const saved = settings?.[p.setting] ?? '';
  const [bin, setBin] = useState(saved);
  const [checking, setChecking] = useState(false);
  // Where the program is matters when it isn't found, or the user chose a path; otherwise it stays folded away.
  const [location, setLocation] = useState<boolean>();
  useEffect(() => { setBin(saved); }, [saved]);
  const name = HARNESS_NAME[harness];
  const showLocation = location ?? (!!saved || (!!info && !info.ready));
  const again = async (): Promise<void> => {
    setChecking(true);
    try {
      // Every account, then the programs: one at a time, on a small PC.
      await checkAccountsAgain().catch((e: unknown) => { if (!isOlderApi(e)) throw e; });
      await checkHarnessesAgain();
    } catch (e) { toast.error(e, `Couldn't check ${name}`); } finally { setChecking(false); }
  };
  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-body-s font-semibold">{name}</h3>
          {status && (
            <p className={cx('mt-0.5 flex gap-2 text-label', info && !info.ready ? 'items-start' : 'items-center')}>
              <span className={cx('flex', info && !info.ready && 'mt-1.5')}><StatusDot tone={!info ? 'neutral' : info.ready ? 'success' : 'warning'} /></span>
              <span className={cx('min-w-0 break-words', info && !info.ready ? 'text-fg' : 'text-fg-2')}>
                {!info ? 'Checking…' : info.ready
                  ? `Ready${info.version ? `, version ${info.version}` : ''}${info.detail && info.detail !== 'Ready' ? ` · ${info.detail}` : ''}`
                  : info.detail}
              </span>
            </p>
          )}
        </div>
        {status && <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} loading={checking} onClick={() => void again()}>Check again</Button>}
      </div>
      {status && <AgentAccounts harness={harness} />}
      {/* Under the accounts, whose list ends in a line; without them, a line of its own. */}
      <div className={cx(!status && 'border-t border-line pt-2')}>
        <button type="button" aria-expanded={showLocation} onClick={() => setLocation(!showLocation)}
          className="inline-flex items-center gap-1 rounded-control text-label font-semibold text-fg-2 hover:text-fg">
          {showLocation ? <ChevronDown size={15} /> : <ChevronRight size={15} />}Program location
        </button>
        {showLocation && (
          <div className="mt-2 space-y-1">
            {info?.path && <p className="text-caption break-all text-fg-3">In use: <span className="font-mono">{info.path}</span></p>}
            <Field label={`${name} executable`} hint={p.hint} className="max-w-2xl">
              <div className="flex gap-2">
                <Input value={bin} onChange={(e) => setBin(e.target.value)} placeholder={p.placeholder} className="font-mono" />
                <Button variant="primary" disabled={bin.trim() === saved} onClick={async () => {
                  if (await save({ [p.setting]: bin.trim() }, `${name} path saved`)) invalidate(keys.agentModels);
                }}>Save</Button>
              </div>
            </Field>
          </div>
        )}
      </div>
      {p.about && <p className="text-caption text-fg-3">{p.about}</p>}
    </Card>
  );
}

// ─── Each agent's model ─────────────────────────────────────────────────────

const encode = (c: AgentChoice): string => `${c.harness}|${c.model}`;
const decode = (v: string): AgentChoice => {
  const [harness, model = ''] = v.split('|');
  return { harness: harness === 'codex' ? 'codex' : 'claude', model };
};
const OTHER = 'other';

/** The agents' default models in a sentence: "Generate scripts goes back to Sonnet 5.5, and every other agent to Opus 5.5." */
function defaultsSentence(): string {
  const count = new Map<string, number>();
  for (const a of AGENTS) count.set(a.model, (count.get(a.model) ?? 0) + 1);
  const usual = [...count].sort((a, b) => b[1] - a[1])[0]![0];
  const others = AGENTS.filter((a) => a.model !== usual).map((a) => `${a.name} goes back to ${agentModelLabel(a.model)}`);
  return `${others.length ? `${others.join(', ')}, and every other agent` : 'Every agent goes back'} to ${agentModelLabel(usual)}.`;
}

/** The model of every agent, grouped by the work it does. */
function AgentModels({ codex }: { codex?: AgentHarnesses['codex'] }) {
  const settings = useSettings().data;
  const anyChosen = AGENT_IDS.some((id) => isChosen(settings, id)) || !!settings?.agentModel?.trim();
  const reset = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: 'Put every agent back on its default model?',
      body: `${defaultsSentence()} Conversations already started keep their model.`, confirmLabel: 'Reset to defaults',
    });
    if (!ok) return;
    try {
      await put('/settings', { agents: Object.fromEntries(AGENT_IDS.map((id) => [id, null])), agentModel: '' });
      invalidate(keys.settings);
      toast('success', 'Every agent is back on its default model');
    } catch (e) { toast.error(e, 'Models not reset'); }
  };
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-body-s font-semibold">Models</h3>
          <p className="mt-0.5 text-caption text-fg-3">
            The model each agent&rsquo;s new conversations start on. Conversations already started keep theirs; you can change one at its top in Studio.
          </p>
        </div>
        <OneModelForAll codex={codex} />
        <Button size="sm" variant="ghost" disabled={!anyChosen} onClick={() => void reset()}>Reset to defaults</Button>
      </div>
      {/* The groups flow into two columns in a wide pane, each column as tall as its groups. */}
      <div className="mt-4 gap-x-10 @5xl:columns-2">
        {AGENT_GROUPS.map((g) => (
          <section key={g} aria-label={g} className="mb-4 break-inside-avoid">
            <h4 className="mb-1 text-label font-semibold text-fg-2">{g}</h4>
            <div className="divide-y divide-line border-y border-line">
              {AGENTS.filter((a) => a.group === g).map((a) => <AgentRow key={a.id} agent={a} settings={settings} codex={codex} />)}
            </div>
          </section>
        ))}
      </div>
      <p className="mt-1 text-caption text-fg-3">
        Prices are API prices per million tokens, input / output: Anthropic&rsquo;s for Claude models, OpenAI&rsquo;s for Codex models. MobPilot&rsquo;s cost estimates use them.
        On a Claude or ChatGPT plan, the plan&rsquo;s usage limits apply instead.
      </p>
    </Card>
  );
}

/** "Opus 5.5 (default) · $4 / $20". */
function optionText(o: ModelOption, agent?: AgentInfo): string {
  const isDefault = agent && sameChoice(o.choice, { harness: 'claude', model: agent.model });
  return `${o.name}${isDefault ? ' (default)' : ''}${o.price ? `  ·  ${o.price}` : ''}`;
}

function Options({ groups, agent }: { groups: ModelGroup[]; agent?: AgentInfo }) {
  return <>
    {groups.filter((g) => g.options.length).map((g) => (
      <optgroup key={g.harness} label={g.label}>
        {g.options.map((o) => <option key={encode(o.choice)} value={encode(o.choice)}>{optionText(o, agent)}</option>)}
      </optgroup>
    ))}
  </>;
}

function AgentRow({ agent, settings, codex }: { agent: AgentInfo; settings?: AppSettings; codex?: AgentHarnesses['codex'] }) {
  const choice = agentChoice(settings, agent.id);
  const [typing, setTyping] = useState(false);
  const groups = modelGroups({ agent: agent.id, codex, current: choice });
  const blocked = choice.harness === 'codex' && codex && !codex.ready ? codex.detail : undefined;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,300px)] items-start gap-4 py-2">
      <div className="min-w-0 pt-1">
        <div className="text-body-s font-medium">{agent.name}</div>
        <div className="text-caption text-fg-3">{agent.summary}{agent.claudeOnly ? '. Claude models only: Claude Code starts them.' : ''}</div>
      </div>
      <div className="min-w-0">
        {typing ? (
          <ModelIdInput agent={agent} onCancel={() => setTyping(false)}
            onSave={async (next) => { if (await saveAgentChoice(settings, agent.id, next)) setTyping(false); }} />
        ) : (
          <Select compact aria-label={`${agent.name} model`} value={encode(choice)}
            onChange={(e) => { if (e.target.value === OTHER) setTyping(true); else void saveAgentChoice(settings, agent.id, decode(e.target.value)); }}>
            <Options groups={groups} agent={agent} />
            <option value={OTHER}>Another model ID…</option>
          </Select>
        )}
        {blocked && <p className="mt-1 text-caption text-warning">Codex can&rsquo;t run agents now, so {agent.name} won&rsquo;t start: {blocked}</p>}
      </div>
    </div>
  );
}

/** A model ID that isn't listed: an older model, an alias, or one a company gateway serves. Its program follows from its name. */
function ModelIdInput({ agent, onSave, onCancel }: { agent: AgentInfo; onSave: (c: AgentChoice) => Promise<void>; onCancel: () => void }) {
  const [id, setId] = useState('');
  const v = id.trim();
  const choice: AgentChoice = { harness: modelHarness(v) ?? 'claude', model: v };
  const error = !v ? undefined
    : !AGENT_MODEL_PATTERN.test(v) ? 'Use letters, digits, dots and hyphens, like claude-opus-4-8 or gpt-6.2-sol.'
      : choiceProblem(agent.id, choice);
  const use = (): void => { if (v && !error) void onSave(choice); };
  return (
    <div className={cx(error && 'mp-invalid')}>
      <div className="flex gap-2">
        <Input compact autoFocus aria-label={`${agent.name} model ID`} value={id} onChange={(e) => setId(e.target.value)} placeholder="claude-opus-4-8" className="min-w-0 flex-1 font-mono"
          onKeyDown={(e) => { if (e.key === 'Enter') use(); if (e.key === 'Escape') onCancel(); }} />
        <Button variant="primary" disabled={!v || !!error} onClick={use}>Use</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
      {error ? <FieldError>{error}</FieldError> : v && <p className="mt-1 text-caption text-fg-3">Runs on {HARNESS_NAME[choice.harness]}.</p>}
    </div>
  );
}

/** One model for every agent that can run on it. Helpers keep a Claude model when it is a Codex one. */
function OneModelForAll({ codex }: { codex?: AgentHarnesses['codex'] }) {
  const groups = modelGroups({ codex }).filter((g) => !g.problem);
  const apply = async (choice: AgentChoice): Promise<void> => {
    const name = agentModelLabel(choice.model, choice.harness);
    const all = oneModelForAll(choice);
    const left = AGENTS.filter((a) => !(a.id in all)).map((a) => a.name);
    const ok = await confirmDialog({
      title: `Run every agent on ${name}?`,
      body: `Each agent's new conversations start on ${name}.${left.length ? ` ${left.join(' and ')} stay on Claude: Claude Code starts them.` : ''} Conversations already started keep their model.`,
      confirmLabel: 'Use for all',
    });
    if (!ok) return;
    try {
      await put('/settings', { agents: all });
      invalidate(keys.settings);
      toast('success', `Every agent now runs on ${name}`, left.length ? `${left.join(' and ')} stay on Claude.` : undefined);
    } catch (e) { toast.error(e, 'Models not changed'); }
  };
  return (
    <Select compact aria-label="Use one model for all" value="" className="w-60"
      onChange={(e) => { if (e.target.value) void apply(decode(e.target.value)); }}>
      <option value="" disabled>Use one model for all…</option>
      <Options groups={groups} />
    </Select>
  );
}

// ─── The rest ───────────────────────────────────────────────────────────────

function OtherSettings({ save }: { save: Save }) {
  const settings = useSettings().data;
  const [port, setPort] = useState('');
  useEffect(() => { setPort(String(settings?.appiumPort ?? 4723)); }, [settings?.appiumPort]);
  return (
    // Two short settings side by side in a wide pane, with a line between them; stacked otherwise.
    <Card className="grid gap-4 p-5 @5xl:grid-cols-2 @5xl:gap-0 @5xl:divide-x @5xl:divide-line">
      <Field label="Appium port" hint="The bundled Appium server listens on 127.0.0.1 at this port. Takes effect after restarting MobPilot." className="@5xl:pr-6">
        <div className="flex gap-2">
          <Input value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} className="w-32 font-mono" />
          <Button variant="primary" disabled={port === String(settings?.appiumPort ?? 4723)} onClick={() => void save({ appiumPort: Number(port) || 4723 })}>Save</Button>
        </div>
      </Field>
      <div className="flex items-start justify-between gap-4 border-t border-line pt-4 @5xl:border-t-0 @5xl:pt-0 @5xl:pl-6">
        <div>
          <div className="text-body-s font-medium">Save bugs automatically</div>
          <div className="text-caption text-fg-3">When the agent finds a bug it is saved straight away and testing continues. Turn off to review each bug (Save / Not a bug) before it is saved.</div>
        </div>
        <Switch label="Save bugs automatically" checked={settings?.autoSaveBugs ?? true}
          onChange={(v) => void save({ autoSaveBugs: v }, v ? 'Bugs will be saved automatically' : 'Bugs will wait for your review')} />
      </div>
    </Card>
  );
}
