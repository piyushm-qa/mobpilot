import { XMLParser } from 'fast-xml-parser';
import type { UiNode } from '@mobpilot/shared';
import { parseBounds } from './bounds';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

interface RawNode {
  '@_text'?: string;
  '@_resource-id'?: string;
  '@_class'?: string;
  '@_content-desc'?: string;
  '@_bounds'?: string;
  '@_clickable'?: string;
  '@_enabled'?: string;
  '@_focused'?: string;
  '@_package'?: string;
  '@_scrollable'?: string;
  '@_checkable'?: string;
  '@_checked'?: string;
  '@_password'?: string;
  node?: RawNode | RawNode[];
}

function toArray(v: RawNode | RawNode[] | undefined): RawNode[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function normalize(n: RawNode): UiNode {
  return {
    text: n['@_text'] ?? '',
    resourceId: n['@_resource-id'] ?? '',
    className: n['@_class'] ?? '',
    contentDesc: n['@_content-desc'] ?? '',
    bounds: parseBounds(n['@_bounds'] ?? ''),
    clickable: n['@_clickable'] === 'true',
    enabled: n['@_enabled'] === 'true',
    focused: n['@_focused'] === 'true',
    packageName: n['@_package'] ?? '',
    scrollable: n['@_scrollable'] === 'true',
    checkable: n['@_checkable'] === 'true',
    checked: n['@_checked'] === 'true',
    password: n['@_password'] === 'true',
    children: toArray(n.node).map(normalize),
  };
}

export function parseUiTree(xml: string): UiNode {
  // `uiautomator dump /dev/tty` appends "UI hierchary dumped to: /dev/tty".
  const start = xml.indexOf('<');
  const end = xml.lastIndexOf('>');
  const clean = start >= 0 && end > start ? xml.slice(start, end + 1) : xml;
  const doc = parser.parse(clean) as { hierarchy?: { node?: RawNode | RawNode[] } };
  return {
    text: '',
    resourceId: '',
    className: 'hierarchy',
    contentDesc: '',
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    clickable: false,
    enabled: true,
    focused: false,
    children: toArray(doc.hierarchy?.node).map(normalize),
  };
}
