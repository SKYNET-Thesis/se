import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Blockly paints its category toolbox at z-index 70 and its flyout, scrollbars and drag surface at 20-80. Without a stacking context on the
 * host those numbers compete with the whole page, and the toolbox showed THROUGH the navigation drawer (z-50). `isolate` keeps them inside the canvas.
 */
describe('Blockly canvas stacking', () => {
  it('the host element is its own stacking context', () => {
    const source = readFileSync(new URL('./BlocklyCanvas.tsx', import.meta.url), 'utf8');
    expect(source).toMatch(/className="vista-blockly isolate /);
  });
});
