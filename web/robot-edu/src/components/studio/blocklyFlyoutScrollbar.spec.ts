import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Closed Blockly flyouts kept their scrollbar on screen: the CSS reset (`svg { display: block }`) overrode Blockly's `display="none"` attribute.
 * jsdom does not apply SVG presentation attributes, so the behaviour itself is checked in real Chrome (tests/e2e/ide-ux-browser.spec.ts).
 */
describe('Blockly flyout scrollbar', () => {
  const css = readFileSync(resolve(__dirname, '../../index.css'), 'utf8');
  it('an SVG marked display="none" stays hidden despite the CSS reset', () => {
    expect(css).toMatch(/svg\[display='none'\]\s*\{\s*display:\s*none;\s*\}/);
  });
  it('is not "fixed" by hiding Blockly scrollbars altogether', () => {
    expect(css).not.toMatch(/blockly\w*Scrollbar[^{]*\{[^}]*display:\s*none/i);
  });
});
