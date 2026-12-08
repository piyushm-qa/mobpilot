import { XMLParser } from 'fast-xml-parser';
import type { UiNode } from '@mobpilot/shared';

/**
 * WebDriverAgent's page source (XCUITest element tree) → the same UiNode tree Android screens use,
 * so the agent's outline, tap-by-locator, inspector and bug highlights work unchanged.
 *
 *   <XCUIElementTypeButton type="XCUIElementTypeButton" name="login" label="Log in" enabled="true"
 *     visible="true" accessible="true" x="16" y="700" width="358" height="50" index="3"/>
 *
 * Mapping: type → className, name (accessibility identifier) → resourceId, label → contentDesc,
 * value → text. Bounds come in points and are scaled to screenshot pixels.
 */

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', preserveOrder: true, parseAttributeValue: false, trimValues: true });

/** Element types a person can tap or type into. */
const INTERACTIVE = new Set([
  'Button', 'Cell', 'Link', 'Switch', 'Toggle', 'TextField', 'SecureTextField', 'SearchField', 'TextView', 'Slider',
  'SegmentedControl', 'Tab', 'Key', 'MenuItem', 'CheckBox', 'RadioButton', 'Stepper', 'PickerWheel', 'Icon',
  'DatePicker', 'Picker', 'PageIndicator', 'Incrementor', 'ColorWell', 'PopUpButton', 'MenuButton', 'ComboBox',
]);
const SCROLLABLE = new Set(['ScrollView', 'Table', 'CollectionView', 'WebView', 'TextView']);
const CHECKABLE = new Set(['Switch', 'Toggle', 'CheckBox', 'RadioButton']);

type Attrs = Record<string, string | undefined>;
interface Ordered { [tag: string]: Ordered[] | Attrs | undefined; ':@'?: Attrs }

/** "XCUIElementTypeButton" → "Button". */
export const shortType = (t: string): string => t.replace(/^XCUIElementType/, '');

function tagOf(o: Ordered): string | undefined {
  return Object.keys(o).find((k) => k !== ':@' && k !== '#text' && k !== '?xml');
}

function convert(o: Ordered, scale: number): UiNode | null {
  const tag = tagOf(o);
  if (!tag) return null;
  const a = o[':@'] ?? {};
  const type = a['type'] || tag;
  const kind = shortType(type);
  const kids = (o[tag] as Ordered[] | undefined) ?? [];
  const children = kids.map((k) => convert(k, scale)).filter((n): n is UiNode => n !== null);
  const visible = a['visible'] !== 'false';
  // WebDriverAgent lists off-screen elements too. Android's dump has only what is on screen; keep
  // an invisible element only when something inside it is visible.
  if (!visible && children.length === 0) return null;
  const px = (v: string | undefined): number => Math.round((Number(v) || 0) * scale);
  const label = a['label'] ?? '';
  const name = a['name'] ?? '';
  const value = a['value'] ?? '';
  const checkable = CHECKABLE.has(kind);
  return {
    // Static text carries its words in the label; fields carry what was typed (or the placeholder) in the value.
    text: value || (kind === 'StaticText' ? label : ''),
    // `name` is the accessibility identifier, or the label when the app set none: drop that copy.
    resourceId: name && name !== label ? name : '',
    className: type,
    contentDesc: label,
    bounds: { x: px(a['x']), y: px(a['y']), width: px(a['width']), height: px(a['height']) },
    clickable: INTERACTIVE.has(kind) && a['enabled'] !== 'false',
    enabled: a['enabled'] !== 'false',
    focused: a['focused'] === 'true' || a['hasFocus'] === 'true',
    scrollable: SCROLLABLE.has(kind),
    checkable,
    checked: checkable ? value === '1' || value === 'true' || a['selected'] === 'true' : a['selected'] === 'true',
    password: kind === 'SecureTextField',
    children,
  };
}

/** Parses WebDriverAgent's XML page source. `scale` = screenshot pixels per point. */
export function parseIosSource(xml: string, scale = 1): UiNode {
  const doc = parser.parse(xml) as Ordered[];
  const children: UiNode[] = [];
  for (const o of doc) {
    const n = convert(o, scale);
    if (n) children.push(n);
  }
  return {
    text: '', resourceId: '', className: 'hierarchy', contentDesc: '',
    bounds: { x: 0, y: 0, width: 0, height: 0 }, clickable: false, enabled: true, focused: false, children,
  };
}
