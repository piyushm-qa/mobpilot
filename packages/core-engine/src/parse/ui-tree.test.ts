import { describe, it, expect } from 'vitest';
import { parseUiTree } from './ui-tree';

const XML = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout"
        content-desc="" clickable="false" enabled="true" focused="false"
        bounds="[0,0][1080,2400]">
    <node index="0" text="Sign in" resource-id="com.app:id/btn"
          class="android.widget.Button" content-desc="submit"
          clickable="true" enabled="true" focused="false"
          bounds="[40,100][1040,260]" />
  </node>
</hierarchy>`;

describe('parseUiTree', () => {
  it('produces a synthetic root with the top node as a child', () => {
    const root = parseUiTree(XML);
    expect(root.className).toBe('hierarchy');
    expect(root.children).toHaveLength(1);
  });

  it('normalizes node attributes and booleans', () => {
    const btn = parseUiTree(XML).children[0]!.children[0]!;
    expect(btn.text).toBe('Sign in');
    expect(btn.resourceId).toBe('com.app:id/btn');
    expect(btn.className).toBe('android.widget.Button');
    expect(btn.contentDesc).toBe('submit');
    expect(btn.clickable).toBe(true);
    expect(btn.enabled).toBe(true);
    expect(btn.bounds).toEqual({ x: 40, y: 100, width: 1000, height: 160 });
  });
});
