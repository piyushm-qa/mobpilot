import type { Bounds, UiNode } from '@mobpilot/shared';

/**
 * One node of `agent-device snapshot --json` (agent-device 0.21 `SnapshotNode`): a flat list where each node
 * names its parent by `parentIndex`. Only the fields MobPilot maps are listed; the rest are ignored.
 */
export interface AgentDeviceNode {
  index: number;
  parentIndex?: number;
  ref?: string;
  /** Native class, e.g. android.widget.Button. */
  type?: string;
  role?: string;
  /** Android: the view's text, or its content description when it has no text. */
  label?: string;
  /** Android: present only when it differs from `label` ('' = a described view with no text). */
  text?: string;
  /** Android: present only when it isn't already the `label`. */
  contentDescription?: string;
  /** Android: the field's content (EditText), never a static label. */
  value?: string;
  /** Android resource-id. */
  identifier?: string;
  rect?: Bounds;
  enabled?: boolean;
  focused?: boolean;
  checked?: boolean;
  clickable?: boolean;
  scrollable?: boolean;
  password?: boolean;
  bundleId?: string;
}

export interface AgentDeviceSnapshot {
  nodes?: AgentDeviceNode[];
  appBundleId?: string;
  /** `{ unit: 'px' }` by default on Android; `dp` would need scaling back to screenshot pixels. */
  coordinates?: { unit: 'px' | 'dp' | 'pt'; pixelDensity?: number };
  truncated?: boolean;
}

const ZERO: Bounds = { x: 0, y: 0, width: 0, height: 0 };

/**
 * Maps an agent-device snapshot onto MobPilot's UiNode tree, so the compact tree, locator ranking,
 * check_locator, the Inspector and bug highlights work exactly as with a uiautomator dump. Text is copied
 * verbatim (a cropped "Sel…" label must reach the agent as it is). Each node keeps its agent-device ref.
 */
export function parseAgentDeviceSnapshot(data: AgentDeviceSnapshot): UiNode {
  const scale = data.coordinates?.unit === 'dp' && data.coordinates.pixelDensity ? data.coordinates.pixelDensity : 1;
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  const byIndex = new Map<number, UiNode>();
  const root: UiNode = { text: '', resourceId: '', className: 'hierarchy', contentDesc: '', bounds: ZERO, clickable: false, enabled: true, focused: false, children: [] };

  for (const n of nodes) byIndex.set(n.index, toUiNode(n, scale, data.appBundleId));
  for (const n of nodes) {
    const node = byIndex.get(n.index)!;
    const parent = n.parentIndex !== undefined ? byIndex.get(n.parentIndex) : undefined;
    (parent && parent !== node ? parent : root).children.push(node);
  }
  return root;
}

function toUiNode(n: AgentDeviceNode, scale: number, appBundleId?: string): UiNode {
  const shown = n.text ?? n.label ?? '';
  // A field's content is in `value`; uiautomator reports it as the node's text.
  const text = typeof n.value === 'string' && n.value !== '' ? n.value : shown;
  // A view with a description and no text is labelled by the description and reports text ''.
  const contentDesc = n.contentDescription ?? (n.text === '' ? n.label ?? '' : '');
  const r = n.rect ?? ZERO;
  const node: UiNode = {
    text,
    resourceId: n.identifier ?? '',
    className: n.type ?? n.role ?? '',
    contentDesc,
    packageName: n.bundleId ?? appBundleId ?? '',
    bounds: scale === 1 ? { ...r } : { x: Math.round(r.x * scale), y: Math.round(r.y * scale), width: Math.round(r.width * scale), height: Math.round(r.height * scale) },
    clickable: n.clickable === true,
    // Absent means the producer did not read it; uiautomator's default for a listed node is enabled.
    enabled: n.enabled !== false,
    focused: n.focused === true,
    scrollable: n.scrollable === true,
    checkable: n.checked !== undefined,
    checked: n.checked === true,
    password: n.password === true,
    children: [],
  };
  if (n.ref) node.ref = n.ref.replace(/^@/, '');
  return node;
}
