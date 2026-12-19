import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { PythonEditor } from '../components/learning/PythonEditor';

/** Dev-only page for tests/ide: the real PythonEditor on its own, no API and no sign-in. It is not part of `vite build` (only index.html is). */
function Harness() {
  const [code, setCode] = useState('');
  (window as unknown as { __code: string }).__code = code;
  return <PythonEditor value={code} onChange={setCode} height="18rem" />;
}
createRoot(document.getElementById('root')!).render(<Harness />);
