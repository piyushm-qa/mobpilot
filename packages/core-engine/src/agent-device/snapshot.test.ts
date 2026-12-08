import { describe, expect, it } from 'vitest';
import { parseAgentDeviceSnapshot, type AgentDeviceNode } from './snapshot';
import { compactTree, findMatches, fromWdioSelector } from '../locators';

/** A login screen as agent-device 0.21 reports an Android tree (flat nodes, parentIndex, dense refs). */
const nodes: AgentDeviceNode[] = [
  { index: 0, ref: 'e0', type: 'android.widget.FrameLayout', rect: { x: 0, y: 0, width: 1080, height: 2400 } },
  { index: 1, parentIndex: 0, ref: 'e1', type: 'android.widget.TextView', label: 'Sel…', identifier: 'com.shop:id/title', rect: { x: 40, y: 100, width: 300, height: 60 } },
  // A described image button with no text: label is the description and text is ''.
  { index: 2, parentIndex: 0, ref: 'e2', type: 'android.widget.ImageButton', label: 'Close', text: '', clickable: true, rect: { x: 980, y: 90, width: 80, height: 80 } },
  // Text plus a separate accessibility description.
  { index: 3, parentIndex: 0, ref: 'e3', type: 'android.widget.Button', label: 'Log in', contentDescription: 'login_button', identifier: 'com.shop:id/login', clickable: true, rect: { x: 40, y: 1000, width: 1000, height: 150 } },
  // An email field: its content is the value.
  { index: 4, parentIndex: 0, ref: 'e4', type: 'android.widget.EditText', label: 'Email', value: 'qa@example.com', identifier: 'com.shop:id/email', focused: true, rect: { x: 40, y: 600, width: 1000, height: 140 } },
  { index: 5, parentIndex: 0, ref: 'e5', type: 'android.widget.EditText', label: 'Password', password: true, identifier: 'com.shop:id/password', rect: { x: 40, y: 780, width: 1000, height: 140 } },
  { index: 6, parentIndex: 0, ref: 'e6', type: 'android.widget.CheckBox', label: 'Remember me', checked: false, clickable: true, enabled: false, rect: { x: 40, y: 940, width: 400, height: 50 } },
];

describe('parseAgentDeviceSnapshot', () => {
  const root = parseAgentDeviceSnapshot({ nodes, appBundleId: 'com.shop', coordinates: { unit: 'px' } });
  const frame = root.children[0]!;

  it('rebuilds the tree under a hierarchy root like a uiautomator dump', () => {
    expect(root.className).toBe('hierarchy');
    expect(root.children).toHaveLength(1);
    expect(frame.children.map((c) => c.ref)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
  });

  it('keeps text verbatim, including a cropped label', () => {
    expect(frame.children[0]!.text).toBe('Sel…');
    expect(compactTree(root)).toContain('text="Sel…"');
  });

  it('shows each node ref in the compact tree the agent reads', () => {
    expect(compactTree(root)).toMatch(/\[0\.2\] ref=e3 Button text="Log in"/);
  });

  it('splits text and content description the way uiautomator does', () => {
    const [, close, login] = frame.children;
    expect(close).toMatchObject({ text: '', contentDesc: 'Close', clickable: true });
    expect(login).toMatchObject({ text: 'Log in', contentDesc: 'login_button', resourceId: 'com.shop:id/login' });
  });

  it('reports a field by its content and keeps password, focus, checkable and enabled flags', () => {
    const [, , , email, password, remember] = frame.children;
    expect(email).toMatchObject({ text: 'qa@example.com', focused: true });
    expect(password!.password).toBe(true);
    expect(remember).toMatchObject({ checkable: true, checked: false, enabled: false });
    expect(email!.packageName).toBe('com.shop');
  });

  it('works with the existing locators (check_locator, tap by selector)', () => {
    const byDesc = fromWdioSelector('~login_button')!;
    expect(findMatches(root, byDesc.strategy, byDesc.value)).toHaveLength(1);
    const byId = fromWdioSelector('id=com.shop:id/email')!;
    expect(findMatches(root, byId.strategy, byId.value)?.[0]?.node.bounds).toEqual({ x: 40, y: 600, width: 1000, height: 140 });
  });

  it('scales dp geometry back to screenshot pixels', () => {
    const t = parseAgentDeviceSnapshot({ nodes: [{ index: 0, rect: { x: 10, y: 20, width: 30, height: 40 } }], coordinates: { unit: 'dp', pixelDensity: 2.625 } });
    expect(t.children[0]!.bounds).toEqual({ x: 26, y: 53, width: 79, height: 105 });
  });

  it('puts nodes whose parent is missing under the root instead of dropping them', () => {
    const t = parseAgentDeviceSnapshot({ nodes: [{ index: 7, parentIndex: 99, label: 'Orphan' }] });
    expect(t.children[0]!.text).toBe('Orphan');
  });
});
