import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Owner decision: the Web code editor and code viewer are light; only VISTA Desktop is dark. Real appearance is checked in the browser. */
describe('Web Python surfaces are light', () => {
  it.each(['components/learning/PythonEditor.tsx', 'components/learning/PythonSourceViewer.tsx', 'pages/PythonLab.tsx', 'components/teacher/SubmissionReviewDetail.tsx'])('%s has no dark surface', (file) => {
    const source = readFileSync(resolve(__dirname, '../..', file), 'utf8');
    expect(source).not.toMatch(/theme="dark"|oneDark|bg-\[#0[0-9a-f]|bg-\[#1[0-9a-f]|bg-\[#2/);
  });
});
