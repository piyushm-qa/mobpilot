// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { canRender3D, enhanceLoader } from './logo3d';

describe('3D logo', () => {
  // jsdom has no WebGL, like a browser with the GPU blocked: the CSS loader must stay as it is.
  it('leaves the CSS loader untouched where WebGL is unavailable', () => {
    const root = document.createElement('div');
    root.className = 'mp-loader';
    root.innerHTML = '<div class="mp-loader-view"><div class="mp-loader-stage"></div></div>';
    const before = root.innerHTML;
    expect(canRender3D()).toBe(false);
    const undo = enhanceLoader(root);
    expect(root.dataset.mp3d).toBeUndefined();
    expect(root.innerHTML).toBe(before);
    undo();
    expect(root.innerHTML).toBe(before);
  });
});
