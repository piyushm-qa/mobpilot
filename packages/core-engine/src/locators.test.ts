import { describe, expect, it } from 'vitest';
import { parseUiTree } from './parse/ui-tree';
import { compactTree, countMatches, fromWdioSelector, nodeAtPoint, rankLocators, a11yFindings, nodeAtPath } from './locators';

const XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.shop" content-desc="" clickable="false" enabled="true" focused="false" bounds="[0,0][1080,2400]">
  <node index="0" text="Login" resource-id="com.shop:id/login" class="android.widget.Button" package="com.shop" content-desc="login_button" clickable="true" enabled="true" focused="false" bounds="[100,1000][980,1150]" />
  <node index="1" text="Email" resource-id="com.shop:id/email" class="android.widget.EditText" package="com.shop" content-desc="" clickable="true" enabled="true" focused="false" bounds="[100,600][980,750]" />
  <node index="2" text="Help" resource-id="" class="android.widget.TextView" package="com.shop" content-desc="" clickable="true" enabled="true" focused="false" bounds="[100,1300][130,1330]" />
  <node index="3" text="Help" resource-id="" class="android.widget.TextView" package="com.shop" content-desc="" clickable="false" enabled="true" focused="false" bounds="[100,1400][500,1450]" />
  <node index="4" text="" resource-id="" class="android.widget.ImageButton" package="com.shop" content-desc="" clickable="true" enabled="true" focused="false" bounds="[0,0][40,40]" />
</node>
</hierarchy>UI hierchary dumped to: /dev/tty`;

const root = parseUiTree(XML);

describe('locators', () => {
  it('parses the dump despite the uiautomator trailer', () => {
    expect(root.children[0]!.children).toHaveLength(5);
    expect(root.children[0]!.packageName).toBe('com.shop');
  });

  it('ranks accessibility id first when unique', () => {
    const login = nodeAtPath(root, '0.0')!;
    const ranked = rankLocators(root, login);
    expect(ranked[0]).toMatchObject({ strategy: 'accessibility id', value: 'login_button', matches: 1, wdio: '~login_button' });
    expect(ranked.map((r) => r.strategy)).toEqual(['accessibility id', 'id', '-android uiautomator', '-android uiautomator', 'xpath']);
  });

  it('puts unique locators ahead of ambiguous ones', () => {
    const help = nodeAtPath(root, '0.2')!;
    const ranked = rankLocators(root, help);
    // text "Help" matches twice; xpath with class TextView + text also twice → all ambiguous
    expect(ranked.every((r) => r.matches === 2)).toBe(true);
  });

  it('counts uiselector and xpath subsets', () => {
    expect(countMatches(root, '-android uiautomator', 'new UiSelector().textContains("Hel")')).toBe(2);
    expect(countMatches(root, 'xpath', '//android.widget.EditText[@resource-id="com.shop:id/email"]')).toBe(1);
    expect(countMatches(root, 'xpath', '//*[contains(@text,"Log")]')).toBe(1);
    expect(countMatches(root, 'id', 'email')).toBe(1);
    expect(countMatches(root, 'xpath', '//a/b[1]')).toBeNull();
  });

  it('finds the deepest node under a point', () => {
    expect(nodeAtPoint(root, 500, 1050)?.path).toBe('0.0');
  });

  it('reports accessibility findings', () => {
    expect(a11yFindings(nodeAtPath(root, '0.4')!).length).toBeGreaterThanOrEqual(2);
    expect(a11yFindings(nodeAtPath(root, '0.0')!)).toEqual([]);
  });

  it('round-trips wdio selectors', () => {
    expect(fromWdioSelector('~a')).toEqual({ strategy: 'accessibility id', value: 'a' });
    expect(fromWdioSelector('android=new UiSelector().text("x")')?.strategy).toBe('-android uiautomator');
  });

  it('renders a compact outline with best locators', () => {
    const out = compactTree(root);
    expect(out).toContain('Button text="Login" desc="login_button" id=login clickable');
    expect(out).toContain('→ ~login_button');
  });
});
