import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Check, ChevronDown } from 'lucide-react';
import {
  AGENT_MODELS, AGENT_MODEL_PATTERN, CODEX_MODELS, HARNESS_NAME, agentChoice, agentInfo, agentModelById, agentModelLabel, agentModelPrice, sameChoice, sessionAgentId, sessionChoice, sideName,
  type AgentChoice, type AgentHarness, type AgentHarnesses, type AgentId, type AgentModel, type AppSettings, type CodexModel, type Session,
} from '@mobpilot/shared';
import { post, put } from '../../lib/api';
import { isOlderApi, keys, useAgentHarnesses, useSettings } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, plural } from '../../lib/format';
import { useApp } from '../../store/app';
import { Button, FieldError, Input, toast } from '../../ui';

const DEFAULT_SUMMARY = 'The model Claude Code uses on this PC, set with /model in a terminal.';
const DEFAULT_SUMMARY_OF: Record<AgentHarness, string> = {
  claude: DEFAULT_SUMMARY,
  codex: 'The model Codex uses for your account, set in Codex itself.',
};
const PRICE_HEADING = 'API price per million tokens, in / out';

// ─── The models a menu offers ───────────────────────────────────────────────

/**
 * One model in a menu or a list: what choosing it saves, and what to show for it. `move`: what choosing it does to a
 * conversation on the other program.
 */
export interface ModelOption { choice: AgentChoice; name: string; summary?: string; price?: string; note?: string; move?: string; recommended?: boolean }

/** The models of one program. `problem`: why that program can't run agents now. */
export interface ModelGroup { harness: AgentHarness; label: string; options: ModelOption[]; problem?: string }

const claudeOption = (m: AgentModel): ModelOption => ({
  choice: { harness: 'claude', model: m.id }, name: m.name, summary: m.summary, price: agentModelPrice(m), ...(m.priceNote ? { note: m.priceNote } : {}), ...(m.recommended ? { recommended: true } : {}),
});
const codexOption = (m: CodexModel): ModelOption => ({
  choice: { harness: 'codex', model: m.id }, name: m.name,
  summary: m.summary ?? 'Your Codex account offers it. MobPilot has no price for it yet, so its cost is not counted.',
  ...(m.price ? { price: agentModelPrice({ price: m.price }) } : {}), ...(m.recommended ? { recommended: true } : {}),
});
const defaultOption = (harness: AgentHarness): ModelOption => ({ choice: { harness, model: '' }, name: `${HARNESS_NAME[harness]} default`, summary: DEFAULT_SUMMARY_OF[harness] });

/**
 * The models to offer, by program. Codex's are the ones the signed-in account can use, and none while Codex can't run
 * agents, except in a Codex conversation (`only` or `on: 'codex'`), which lists the models MobPilot knows. An agent
 * that only runs on Claude gets no Codex models. The current choice is always listed, also a model ID typed in Settings.
 */
export function modelGroups(o: { agent?: AgentId; codex?: AgentHarnesses['codex']; current?: AgentChoice; only?: AgentHarness; on?: AgentHarness }): ModelGroup[] {
  const groups: ModelGroup[] = [];
  const codexConversation = o.only === 'codex' || o.on === 'codex';
  if (o.only !== 'codex') groups.push({ harness: 'claude', label: HARNESS_NAME.claude, options: [...AGENT_MODELS.map(claudeOption), defaultOption('claude')] });
  if (o.only !== 'claude' && !(o.agent && agentInfo(o.agent).claudeOnly)) {
    const ready = !!o.codex?.ready;
    const listed: readonly CodexModel[] = ready && o.codex!.models.length ? o.codex!.models : codexConversation ? CODEX_MODELS : [];
    groups.push({
      harness: 'codex', label: HARNESS_NAME.codex,
      options: [...listed.map(codexOption), ...(ready || codexConversation ? [defaultOption('codex')] : [])],
      ...(ready ? {} : { problem: o.codex?.detail ?? 'Checking whether Codex can run agents…' }),
    });
  }
  const cur = o.current;
  if (cur && !groups.some((g) => g.options.some((x) => sameChoice(x.choice, cur)))) {
    const extra: ModelOption = { choice: cur, name: agentModelLabel(cur.model, cur.harness), summary: 'A model ID set in Settings → Agent.' };
    const group = groups.find((g) => g.harness === cur.harness);
    if (group) group.options.push(extra);
    else groups.push({ harness: cur.harness, label: HARNESS_NAME[cur.harness], options: [extra] });
  }
  return groups;
}

/** What an agent's model falls back to without a choice of its own: the one model earlier versions had, else its default. */
const fallbackOf = (settings: AppSettings | undefined, id: AgentId): AgentChoice => agentChoice(settings ? { agentModel: settings.agentModel } : undefined, id);

/** Saves the model an agent's new conversations start on. Its own default is saved as no choice, so it follows the default. */
export async function saveAgentChoice(settings: AppSettings | undefined, id: AgentId, choice: AgentChoice): Promise<boolean> {
  try {
    await put('/settings', { agents: { [id]: sameChoice(choice, fallbackOf(settings, id)) ? null : choice } });
    invalidate(keys.settings);
    toast('success', `${agentInfo(id).name} now runs on ${agentModelLabel(choice.model, choice.harness)}`, 'New conversations start on it. Conversations already started keep their model.');
    return true;
  } catch (e) {
    toast.error(e, 'Model not changed');
    return false;
  }
}

/**
 * Moves one conversation to another model from its next message: of its own program, or of the other one (a hand-over,
 * from a summary). Undefined when it was not saved.
 */
async function saveSessionModel(projectId: string, sessionId: string, choice: AgentChoice): Promise<AgentChoice | undefined> {
  try {
    const saved = await put<Session>(`/projects/${projectId}/sessions/${sessionId}/model`, { model: choice.model, harness: choice.harness });
    invalidate(keys.sessions(projectId));
    const now: AgentChoice = saved.handoverTo ?? { harness: saved.harness ?? choice.harness, model: saved.model ?? choice.model };
    if (saved.handoverTo) toast('success', `This conversation moves to ${sideName(now)}`, 'With your next message. It carries on in a new conversation there, from a summary of this one, and can look up the rest.');
    else toast('success', `This conversation moves to ${agentModelLabel(now.model, now.harness)}`, 'From your next message, never in the middle of a turn.');
    return now;
  } catch (e) {
    toast.error(e, 'Model not changed');
    return undefined;
  }
}

/** Under a model of the other program: what choosing it does to the conversation. */
const moveNote = (o: ModelOption): string =>
  `Moves this conversation to ${HARNESS_NAME[o.choice.harness]}: ${o.choice.model ? o.name : 'its default model'} gets a summary of it so far and can look up the rest.`;

/** A conversation's menu, on program `on`: both programs, the other one's models saying what choosing one does. */
function conversationGroups(groups: ModelGroup[], on: AgentHarness, otherFirst = false): ModelGroup[] {
  const marked = groups.map((g) => (g.harness === on ? g : { ...g, options: g.options.map((o) => ({ ...o, move: moveNote(o) })) }));
  return otherFirst ? [...marked.filter((g) => g.harness !== on), ...marked.filter((g) => g.harness === on)] : marked;
}

// ─── The menu ───────────────────────────────────────────────────────────────

/** Closes a menu on a click outside it and on Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open, close]);
  return ref;
}

interface MenuProps {
  /** The button's name for screen readers ("Agent model: Opus 5.5"). */
  name: string;
  label: string;
  prefix?: string;
  title: string;
  /** A dot: the conversation still runs on another model until the next message. */
  pending?: boolean;
  /** A warning: this model's program can't run agents now. */
  warn?: boolean;
  heading: string;
  groups: ModelGroup[];
  current: AgentChoice;
  /** Shown with "Default" in the list: the agent's own default model. */
  agentDefault?: AgentChoice;
  footer: (close: () => void) => ReactNode;
  onPick: (choice: AgentChoice) => Promise<unknown>;
  up?: boolean;
  align?: 'left' | 'right';
  /** Shown as a button of its own (in a stop note), not as a label in a bar. */
  button?: boolean;
}

/** A model switch: the model's name, and a menu of the models with what each is good for and its price. */
function ModelMenu(p: MenuProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const close = useCallback((): void => setOpen(false), []);
  const ref = useDismiss(open, close);
  const pick = async (choice: AgentChoice): Promise<void> => {
    setOpen(false);
    if (sameChoice(choice, p.current)) return;
    setSaving(true);
    await p.onPick(choice);
    setSaving(false);
  };
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} disabled={saving} aria-haspopup="true" aria-expanded={open}
        aria-label={p.name} title={p.title}
        className={cx('inline-flex h-7 items-center gap-1.5 rounded-control px-2 text-caption font-medium whitespace-nowrap transition-colors disabled:opacity-60',
          p.button ? 'border border-line bg-surface-1 px-2.5 text-fg hover:bg-surface-2' : open ? 'bg-surface-3 text-fg' : 'text-fg-2 hover:bg-surface-2 hover:text-fg',
          p.button && open && 'bg-surface-2')}>
        {p.prefix && <span className="font-normal text-fg-3">{p.prefix}</span>}
        {p.warn && <AlertTriangle size={13} className="text-warning" aria-hidden />}
        {p.label}
        {p.pending && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />}
        <ChevronDown size={13} className="text-fg-3" />
      </button>
      {open && (
        <div role="menu" aria-label={p.heading}
          className={cx('absolute z-30 max-h-[min(560px,70vh)] w-[400px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-tile border border-line bg-surface-2 p-1 text-label shadow-xl',
            p.up ? 'bottom-full mb-2' : 'top-full mt-1', p.align === 'left' ? 'left-0' : 'right-0')}>
          <div className="flex items-baseline justify-between gap-3 px-2.5 pt-1.5 pb-1 text-caption text-fg-3">
            <span className="font-bold text-fg-2">{p.heading}</span>
            <span>{PRICE_HEADING}</span>
          </div>
          {p.groups.map((g) => (
            <div key={g.harness} role="group" aria-label={g.label}>
              {p.groups.length > 1 && <div className="px-2.5 pt-2 pb-0.5 text-caption font-semibold text-fg-2">{g.label}</div>}
              {g.problem && <p className="flex items-start gap-1.5 px-2.5 py-1 text-caption text-warning"><AlertTriangle size={13} className="mt-px shrink-0" />{g.problem}</p>}
              {g.options.map((o) => (
                <MenuOption key={`${o.choice.harness}|${o.choice.model}`} name={o.name} summary={o.summary} price={o.price} note={o.note} move={o.move}
                  tag={p.agentDefault && sameChoice(o.choice, p.agentDefault) ? 'Default' : !p.agentDefault && o.recommended ? 'Recommended' : undefined}
                  selected={sameChoice(o.choice, p.current)} onPick={() => void pick(o.choice)} />
              ))}
            </div>
          ))}
          <div className="mt-1 border-t border-line px-2.5 pt-2 pb-1.5 text-caption text-fg-3">{p.footer(close)}</div>
        </div>
      )}
    </div>
  );
}

function MenuOption({ name, summary, price, note, move, tag, selected, onPick }: { name: string; summary?: string; price?: string; note?: string; move?: string; tag?: string; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={selected} onClick={onPick}
      className={cx('flex w-full items-start gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors', selected ? 'bg-surface-3' : 'hover:bg-surface-3')}>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 font-medium break-all text-fg">{name}</span>
          {tag && <span className="text-caption font-medium text-accent-text">{tag}</span>}
          {price && <span className="ml-auto text-caption whitespace-nowrap text-fg-3 tabular-nums">{price}</span>}
        </span>
        {summary && <span className="mt-0.5 block text-caption text-fg-3">{summary}</span>}
        {note && <span className="mt-0.5 block text-caption text-fg-3">{note}</span>}
        {move && <span className="mt-0.5 block text-caption text-fg-2">{move}</span>}
      </span>
      <Check size={14} className={cx('mt-0.5 shrink-0 text-accent', !selected && 'invisible')} />
    </button>
  );
}

function SettingsLink({ close, children }: { close: () => void; children: ReactNode }) {
  const go = useApp((s) => s.go);
  return (
    <button type="button" onClick={() => { close(); go('settings', { settingsSection: 'agent' }); }}
      className="mt-1.5 font-medium text-accent-text hover:underline">{children}</button>
  );
}

// ─── Starting a session: the agent's model ──────────────────────────────────

/**
 * The model an agent's new conversations start on, in the form that starts one. Changing it changes that agent's
 * model in Settings. Until MobPilot is restarted onto this version, the one model for every agent, as before.
 */
export function AgentModelPicker({ agent, prefix = 'Model', up, align = 'right' }: { agent: AgentId; prefix?: string; up?: boolean; align?: 'left' | 'right' }) {
  const settings = useSettings().data;
  const harnesses = useAgentHarnesses();
  if (isOlderApi(harnesses.error)) return <ModelPicker up={up} align={align} prefix={prefix} />;
  const info = agentInfo(agent);
  const current = agentChoice(settings, agent);
  const name = agentModelLabel(current.model, current.harness);
  const codex = harnesses.data?.codex;
  const blocked = current.harness === 'codex' && codex && !codex.ready ? codex.detail : undefined;
  return (
    <ModelMenu name={`${info.name} model: ${name}`} label={name} prefix={prefix} warn={!!blocked}
      title={blocked ? `${info.name} runs on Codex, which can't run agents now: ${blocked}` : `New ${info.name} conversations start on ${name}. Click to choose another.`}
      heading={`Model for ${info.name}`} groups={modelGroups({ agent, codex, current })} current={current}
      agentDefault={{ harness: 'claude', model: info.model }}
      onPick={(choice) => saveAgentChoice(settings, agent, choice)} up={up} align={align}
      footer={(close) => <>
        <p>Changes the model new {info.name} conversations start on. Conversations already started keep theirs; change one at its top.</p>
        <SettingsLink close={close}>Choose each agent&rsquo;s model in Settings</SettingsLink>
      </>} />
  );
}

// ─── In a conversation: its own model ───────────────────────────────────────

/**
 * The model of one conversation, at its top. A change moves only this conversation, from its next message: to another
 * model of the program it runs on, or to one of the other program, which carries it on in a new conversation there from
 * a summary (a hand-over). `running` is the model the agent last said it runs on. Until MobPilot is restarted onto this
 * version, the one model for every agent, as before.
 */
export function SessionModelPicker({ projectId, session, running, up, align = 'right' }: { projectId: string; session?: Session | null; running?: string; up?: boolean; align?: 'left' | 'right' }) {
  const settings = useSettings().data;
  const harnesses = useAgentHarnesses();
  const [saved, setSaved] = useState<{ id: string; choice: AgentChoice } | undefined>();
  if (!session || isOlderApi(harnesses.error)) return <ModelPicker running={running} up={up} align={align} />;
  /** What it runs on now, and what it moves to with the next message. */
  const now = sessionChoice(settings, session);
  const current = saved?.id === session.id ? saved.choice : session.handoverTo ?? now;
  const name = agentModelLabel(current.model, current.harness);
  const moving = current.harness !== now.harness;
  const want = agentModelById(current.model)?.id;
  const pending = moving || (!!running && !!want && want !== agentModelById(running)?.id);
  const runningName = running ? agentModelLabel(running, current.harness) : undefined;
  const title = moving
    ? `This conversation runs on ${sideName(now)}. ${sideName(current)} takes it over with your next message, from a summary.`
    : pending ? `This conversation runs on ${runningName}. ${name} takes over with your next message.`
      : `This conversation runs on ${name}, with ${HARNESS_NAME[now.harness]}. Click to choose another.`;
  return (
    <ModelMenu name={`Conversation model: ${name}`} label={name} pending={pending} title={title}
      heading="Model for this conversation" current={current}
      groups={conversationGroups(modelGroups({ agent: sessionAgentId(session), codex: harnesses.data?.codex, current, on: now.harness }), now.harness)}
      onPick={async (choice) => { const next = await saveSessionModel(projectId, session.id, choice); if (next) setSaved({ id: session.id, choice: next }); }}
      up={up} align={align}
      footer={(close) => <>
        <p>
          Moves this conversation only, with your next message, never in the middle of a turn. A model of the other program carries it on in a new conversation there, from a summary of this one, and can look up the rest.
          {now.harness === 'claude' && ' In a long conversation, the first message on another Claude model costs more once: the prompt cache belongs to the old model.'}
        </p>
        <SettingsLink close={close}>Choose the model new conversations start on in Settings</SettingsLink>
      </>} />
  );
}

/** Nothing is ticked in a menu that starts something new. */
const NO_CHOICE: AgentChoice = { harness: 'claude', model: '\u0000' };

/**
 * In the note of a stop no account of the conversation's program can carry on from: a model to carry on with now, the
 * other program's first. A team run's lead moves every agent of the run that stopped ("Move the whole run").
 */
export function CarryOnMenu({ projectId, session }: { projectId: string; session: Session }) {
  const settings = useSettings().data;
  const harnesses = useAgentHarnesses();
  const now = sessionChoice(settings, session);
  const team = session.role === 'lead' ? session.parentId : undefined;
  const label = team ? 'Move the whole run' : 'Carry on with another model';
  const pick = async (choice: AgentChoice): Promise<void> => {
    try {
      const body = { model: choice.model, harness: choice.harness };
      if (team) {
        const r = await post<{ moved: string[] }>(`/orchestrator/teams/${projectId}/${team}/move`, body);
        toast('success', `${plural(r.moved.length, 'agent')} of the run ${r.moved.length === 1 ? 'carries' : 'carry'} on with ${sideName(choice)}`, 'Each got a summary of its own conversation.');
      } else {
        await post(`/projects/${projectId}/sessions/${session.id}/carry-on`, body);
        toast('success', `Carrying on with ${sideName(choice)}`, choice.harness !== now.harness ? 'It gets a summary of the conversation so far and can look up the rest.' : undefined);
      }
      invalidate(keys.sessions(projectId));
    } catch (e) {
      toast.error(e, 'Could not carry on');
    }
  };
  return (
    <ModelMenu name={label} label={label} button align="left"
      title={team ? 'Moves the lead and every agent of this run that stopped to the model you choose. Each gets a summary of its own conversation.' : 'Carries this conversation on now, with the model you choose.'}
      heading={team ? 'Model for the agents that stopped' : 'Model to carry on with'} current={NO_CHOICE}
      groups={conversationGroups(modelGroups({ agent: sessionAgentId(session), codex: harnesses.data?.codex, current: now, on: now.harness }), now.harness, true)}
      onPick={pick}
      footer={(close) => <>
        <p>Carries on now instead of waiting for the limit to reset. A model of the other program starts a new conversation there, from a summary of this one, and can look up the rest.</p>
        <SettingsLink close={close}>Add another account in Settings</SettingsLink>
      </>} />
  );
}

// ─── Until MobPilot restarts: one model for every agent ─────────────────────

/** Saves the one model every agent runs on: what MobPilot before Codex had. Open sessions move to it with their next message. */
export async function saveAgentModel(id: string): Promise<boolean> {
  try {
    await put('/settings', { agentModel: id });
    invalidate(keys.settings);
    toast('success', id ? `The agent now uses ${agentModelLabel(id)}` : 'The agent now uses Claude Code’s default model', 'Open sessions switch with their next message.');
    return true;
  } catch (e) {
    toast.error(e, 'Model not changed');
    return false;
  }
}

/**
 * What the picker shows for the chosen model and the one a session runs on. A session keeps its model
 * until its next message, so for a while the two can differ: `pending` marks that.
 */
export function modelPickerState(chosen: string, running?: string): { label: string; pending: boolean; title: string } {
  const runningName = running ? agentModelLabel(running) : undefined;
  if (!chosen) {
    return {
      label: runningName ?? 'Default model',
      pending: false,
      title: `Claude Code’s default model${runningName ? `; this session runs on ${runningName}` : ''}. Click to choose another.`,
    };
  }
  const name = agentModelLabel(chosen);
  const want = agentModelById(chosen)?.id;
  const pending = !!running && !!want && want !== agentModelById(running)?.id;
  return {
    label: name,
    pending,
    title: pending ? `This session runs on ${runningName}. ${name} takes over with your next message.` : `The agent runs on ${name}. Click to choose another.`,
  };
}

/**
 * The one model every agent runs on, with the MobPilot from before Codex: its name, and a menu of the Claude models
 * with what each is good for and its price. `running` is the model the session's agent reported it runs on.
 */
export function ModelPicker({ running, up, align = 'right', prefix }: { running?: string; up?: boolean; align?: 'left' | 'right'; prefix?: string }) {
  const chosen = useSettings().data?.agentModel?.trim() ?? '';
  const state = modelPickerState(chosen, running);
  const listed = AGENT_MODELS.map(claudeOption);
  const options = chosen && !agentModelById(chosen) ? [...listed, defaultOption('claude'), { choice: { harness: 'claude' as const, model: chosen }, name: chosen, summary: 'Set in Settings → Agent.' }] : [...listed, defaultOption('claude')];
  return (
    <ModelMenu name={`Agent model: ${state.label}`} label={state.label} prefix={prefix} pending={state.pending} title={state.title}
      heading="Model" groups={[{ harness: 'claude', label: HARNESS_NAME.claude, options }]} current={{ harness: 'claude', model: chosen }}
      onPick={(choice) => saveAgentModel(choice.model)} up={up} align={align}
      footer={(close) => <>
        <p>A session switches with your next message, never in the middle of a turn. In a long session, that first message on the new model costs more once: the prompt cache belongs to the old model.</p>
        <SettingsLink close={close}>Use another model ID in Settings</SettingsLink>
      </>} />
  );
}

/** Settings → Agent with the MobPilot from before Codex: every model as a card, plus Claude Code's default and any other model ID. */
export function ModelSettings() {
  const chosen = useSettings().data?.agentModel?.trim() ?? '';
  const listed = !chosen || !!agentModelById(chosen);
  const [other, setOther] = useState(!listed);
  const [custom, setCustom] = useState(listed ? '' : chosen);
  useEffect(() => { setOther(!listed); setCustom(listed ? '' : chosen); }, [chosen, listed]);

  const id = custom.trim();
  const error = id && !AGENT_MODEL_PATTERN.test(id) ? 'Use letters, digits, dots and hyphens, like claude-opus-4-8, or an alias like opus.' : undefined;
  const pick = (next: string): void => {
    setOther(false);
    if (next !== chosen || !listed) void saveAgentModel(next);
  };

  return (
    <div>
      <div className="mb-1.5 text-label font-semibold text-fg">Model</div>
      <div role="radiogroup" aria-label="Agent model" className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-2.5">
        {AGENT_MODELS.map((m) => (
          <ModelCard key={m.id} name={m.name} summary={m.summary} note={m.priceNote} price={agentModelPrice(m)} recommended={m.recommended}
            selected={!other && chosen === m.id} onPick={() => pick(m.id)} />
        ))}
        <ModelCard name="Claude Code default" summary={DEFAULT_SUMMARY} selected={!other && !chosen} onPick={() => pick('')} />
        <ModelCard name="Another model" summary="An older model like claude-opus-4-8, an alias like opus, or a model your company's gateway serves."
          selected={other} onPick={() => setOther(true)} />
      </div>
      {other && (
        <div className={cx('mt-3', error && 'mp-invalid')}>
          <div className="flex items-start gap-2">
            <Input compact aria-label="Model ID" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="claude-opus-4-8" className="flex-1 font-mono"
              onKeyDown={(e) => { if (e.key === 'Enter' && id && !error && id !== chosen) void saveAgentModel(id); }} />
            <Button variant="primary" disabled={!id || !!error || id === chosen} onClick={() => void saveAgentModel(id)}>Use this model</Button>
          </div>
          {error && <FieldError>{error}</FieldError>}
        </div>
      )}
      <p className="mt-2 text-caption text-fg-3">
        Prices are Anthropic&rsquo;s API prices per million tokens, input / output, the same prices MobPilot&rsquo;s cost estimate uses. On a Claude subscription your plan&rsquo;s usage limits apply instead.
        Open sessions move to the chosen model with their next message; you can also switch it at the top of a conversation in Studio.
      </p>
    </div>
  );
}

function ModelCard({ name, summary, note, price, recommended, selected, onPick }: { name: string; summary: string; note?: string; price?: string; recommended?: boolean; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onPick}
      className={cx('flex flex-col justify-start rounded-tile border p-3.5 text-left transition-colors', selected ? 'border-accent bg-accent-soft' : 'border-line bg-surface-1 hover:border-line-strong')}>
      <span className="flex items-baseline gap-2">
        <span className="text-body-s font-bold text-fg">{name}</span>
        {recommended && <span className="text-caption font-medium text-accent-text">Recommended</span>}
        {price && <span className="ml-auto text-caption whitespace-nowrap text-fg-3 tabular-nums">{price}</span>}
      </span>
      <span className="mt-1 block text-caption text-fg-3">{summary}</span>
      {note && <span className="mt-1 block text-caption text-fg-3">{note}</span>}
    </button>
  );
}
