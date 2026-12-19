import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { inputClasses } from '../../components/ui/Field';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { ApiError } from '../../lib/api';
import { EXECUTION_LABEL, REVIEW_LABEL, codingStudioApi, executionTone, reviewTone, type CodingRequestList, type ReviewStatus } from '../../lib/codingStudioApi';

const PAGE = 20;
const STATUSES = Object.keys(REVIEW_LABEL) as ReviewStatus[];

/** Coding Studio requests: programs Students wrote on their own, outside any assignment. Deliberately NOT the Assignment Submissions page, and nothing here reaches the Gradebook. */
export function TeacherCodingRequests() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [language, setLanguage] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<CodingRequestList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { const t = window.setTimeout(() => { setQuery(text.trim()); setPage(0); }, 300); return () => window.clearTimeout(t); }, [text]);
  useEffect(() => {
    if (!token) return;
    let alive = true;
    setData(null);
    codingStudioApi.list(token, { status, language, q: query, limit: PAGE, offset: page * PAGE })
      .then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((e) => { if (alive) setError(e instanceof ApiError ? e.message : 'Could not load Coding Studio requests.'); });
    return () => { alive = false; };
  }, [token, status, language, query, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4" data-testid="teacher-coding-requests">
      <PageHeader title="Coding Studio requests" description="Programs your students wrote and simulated on their own. They are separate from assignment submissions: a score here never changes course progress, a Gradebook or a quiz."
        actions={<Link className="text-sm font-semibold text-accent-ink underline underline-offset-4" to="/teacher/submissions">Assignment submissions</Link>} />
      <div className="flex flex-wrap items-end gap-3" role="search">
        <label className="text-xs text-ink-muted">Search<input className={`${inputClasses} mt-1 w-64`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Title or student" /></label>
        <label className="text-xs text-ink-muted">Review<select className={`${inputClasses} mt-1`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{REVIEW_LABEL[s]}</option>)}</select></label>
        <label className="text-xs text-ink-muted">Language<select className={`${inputClasses} mt-1`} value={language} onChange={(e) => { setLanguage(e.target.value); setPage(0); }}><option value="">All</option><option value="python">Python</option><option value="blockly">Blockly</option></select></label>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error && <LoadingState />}
      {data && data.requests.length === 0 && <EmptyState title="No requests" description="Programs your students send for review appear here." />}
      {data && data.requests.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="min-w-full text-sm">
            <thead className="bg-sunken text-left text-xs uppercase tracking-wide text-ink-muted"><tr>{['Student', 'Program', 'Language', 'Sent', 'Simulation', 'Review', 'Score', 'Robot', ''].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {data.requests.map((r) => (
                <tr key={r.id} data-testid="request-row">
                  <td className="px-3 py-2.5">{r.studentName}<p className="text-xs text-ink-muted">{r.classroomName}</p></td>
                  <td className="px-3 py-2.5"><span className="font-medium text-ink">{r.title}</span><p className="text-xs text-ink-muted">revision {r.revisionNumber}{r.superseded ? ' · replaced by a newer revision' : ''}</p></td>
                  <td className="px-3 py-2.5">{r.language === 'blockly' ? 'Blockly' : 'Python'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{new Date(r.submittedAt).toLocaleString()}</td>
                  <td className="px-3 py-2.5"><Badge tone={r.simulation.ok ? 'ok' : 'danger'}>{r.simulation.ok ? 'PASS' : 'FAIL'}</Badge></td>
                  <td className="px-3 py-2.5"><Badge tone={reviewTone(r.reviewStatus)}>{REVIEW_LABEL[r.reviewStatus]}</Badge></td>
                  <td className="px-3 py-2.5 tabular-nums">{r.score === null ? '—' : `${r.score} / ${r.scoreMax}`}</td>
                  <td className="px-3 py-2.5"><Badge tone={executionTone(r.execution.status)}>{EXECUTION_LABEL[r.execution.status]}</Badge></td>
                  <td className="px-3 py-2.5 text-right"><Link className="font-semibold text-accent-ink underline underline-offset-4" to={`/teacher/coding-studio/${r.id}`}>Review</Link></td>
                </tr>))}
            </tbody>
          </table>
          <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-3 py-2 text-sm text-ink-muted">
            <span>{data.total} request{data.total === 1 ? '' : 's'}</span>
            <span className="flex items-center gap-2"><Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>Page {page + 1} of {pages}<Button size="sm" variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button></span>
          </nav>
        </div>)}
    </div>
  );
}
