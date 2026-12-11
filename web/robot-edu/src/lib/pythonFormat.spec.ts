import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as ruff from '@astral-sh/ruff-wasm-web';
import { beforeAll, describe, expect, it } from 'vitest';
import { formatWith, MAX_FORMAT_CHARS, RUFF_SETTINGS } from './pythonFormat';

// The same WebAssembly formatter the browser loads, run under Node.
let workspace: ruff.Workspace;
beforeAll(() => {
  ruff.initSync({ module: readFileSync(createRequire(import.meta.url).resolve('@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm')) });
  workspace = new ruff.Workspace(RUFF_SETTINGS, ruff.PositionEncoding.Utf16);
});
const run = (source: string) => formatWith(workspace, source);
const code = (source: string) => { const result = run(source); if (!result.ok) throw new Error(result.message); return result.code; };
/** The program's meaning as the parser sees it, without positions. */
const ast = (source: string) => workspace.parse(source).replace(/range: \d+\.\.\d+,?/g, '').replace(/node_index: [^,\n]+,?/g, '').replace(/\s+/g, '');

describe('Format Code', () => {
  it('is allowed by the web CSP: WebAssembly may compile, eval and inline scripts stay blocked', () => {
    const policy = readFileSync('../../infra/terraform/cloudfront-security-headers.tf', 'utf8');
    expect(/"script-src ([^"]*)"/.exec(policy)?.[1]).toBe("'self' 'wasm-unsafe-eval'");
  });


  it('normalises indentation to four spaces and tidies spacing without changing what the program means', () => {
    const source = 'for i in range( 3 ):\n  if i>0 :\n   robot.move_joint( "shoulder_pan",i*10 ,2 )\n  robot.wait(1)\n';
    const result = code(source);
    expect(result).toBe('for i in range(3):\n    if i > 0:\n        robot.move_joint("shoulder_pan", i * 10, 2)\n    robot.wait(1)\n');
    expect(ast(result)).toBe(ast(source));
  });

  it('keeps every comment, quote and string value exactly', () => {
    const source = "# start  \nname='shoulder_pan'   # the joint\ntext = \"a   b\\n\"\nprint( f'{name}  ' )\n";
    const result = code(source);
    expect(result).toContain("name = 'shoulder_pan'  # the joint");
    expect(result).toContain('"a   b\\n"'); expect(result).toContain("f'{name}  '"); expect(result.startsWith('# start\n')).toBe(true);
  });

  it('does not rewrite the inside of a docstring', () => {
    const source = 'def wave( ):\n\t"""  Wave   \n      twice  """\n\trobot.home()\n';
    const result = code(source);
    expect(result).toContain('"""  Wave   \n      twice  """');
    expect(result).toContain('    robot.home()');
  });

  it('formats multiline expressions and every robot command, losing none', () => {
    const source = 'robot.home()\nrobot.move_joint("elbow_flex",\n      30,\n   2)\nrobot.open_gripper()\nrobot.close_gripper(\n)\nrobot.wait(1)\n';
    const result = code(source);
    for (const name of ['home', 'move_joint', 'open_gripper', 'close_gripper', 'wait']) expect(result).toContain(`robot.${name}(`);
    expect(result).toContain('robot.move_joint("elbow_flex", 30, 2)');
    expect(ast(result)).toBe(ast(source));
  });

  it('is stable: formatting formatted code changes nothing', () => {
    const once = code('x=[1,2]\n'); const twice = run(once);
    expect(twice).toEqual({ ok: true, code: once, changed: false });
  });

  it('refuses invalid Python with its position and never guesses the indentation', () => {
    const result = run('if True:\nrobot.home()\n');
    expect(result).toMatchObject({ ok: false, line: 2, column: 1 });
    if (!result.ok) expect(result.message).toMatch(/indented block/);
    expect(run('x = 1\n  y = 2\n')).toMatchObject({ ok: false, line: 2 });
  });

  it('says there is nothing to do for an empty editor, and refuses an oversized program', () => {
    expect(run('')).toMatchObject({ ok: false }); expect(run('  \n\n')).toMatchObject({ ok: false });
    expect(run(`x = 1\n${'#'.repeat(MAX_FORMAT_CHARS)}`)).toMatchObject({ ok: false });
  });

  it('leaves the program alone when tidying it would merge string literals', () => {
    const result = run('label = ("pick" "place")\n');
    expect(result.ok).toBe(false);
  });
});
