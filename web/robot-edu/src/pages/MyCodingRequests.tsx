import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError } from '../lib/api';
import { EXECUTION_LABEL, REVIEW_LABEL, codingStudioApi, executionTone, reviewTone, type CodingRequestList, type CodingRequestStudentDetail } from '../lib/codingStudioApi';

const PAGE = 20;
const openPath = (r: { id: string; language: 'python' | 'blockly' }) => `${r.language === 'blockly' ? '/blockly-lab' : '/python-lab'}?request=${r.id}`;

/** The Student's own Coding Studio requests. Not part of My Learning: these are not assignments and carry no course grade. */
export function MyCodingRequests() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [page, setPage] = useState(0);
  const [data, setData] = useState<CodingRequestList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const linked = useParams().requestId ?? null;   // a notification opens /coding-requests/:requestId: that request is shown open
  const [openId, setOpenId] = useState<string | null>(linked);
  useEffect(() => { if (linked) setOpenId(linked); }, [linked]);
  const [detail, setDetail] = useState<CodingRequestStudentDetail | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!token) return;
    let alive = true; let timer: number | undefined;
    const load = () => codingStudioApi.mine(token, { limit: PAGE, offset: page * PAGE })
      .then((d) => { if (!alive) return; setData(d); setError(null); timer = window.setTimeout(load, 10000); })
      .catch((e) => { if (alive) setError(e instanceof ApiError ? e.message : 'Could not load your requests.'); });
    void load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token, page]);
  useEffect(() => {
    if (!token || !openId) { setDetail(null); return; }
    let alive = true;
    setMissing(false);
    codingStudioApi.mineOne(token, openId).then((d) => { if (alive) setDetail(d); }).catch(() => { if (alive) { setDetail(null); setMissing(true); } });
    return () => { alive = false; };
  }, [token, openId]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4" data-testid="my-coding-requests">
      <PageHeader title="My Requests" description="Programs you sent to an Instructor from Coding Studio. They are separate from your assignments and do not change your course progress or grades."
        actions={<><Link className="text-sm font-semibold text-accent-ink underline underline-offset-4" to="/python-lab">Python Lab</Link><Link className="text-sm font-semibold text-accent-ink underline underline-offset-4" to="/blockly-lab">Blockly Lab</Link></>} />
      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error && <LoadingState />}
      {data && data.requests.length === 0 && <EmptyState title="No requests yet" description="Run a program in Coding Studio, then choose Submit for Review." />}
      {data && data.requests.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="min-w-full text-sm">
            <thead className="bg-sunken text-left text-xs uppercase tracking-wide text-ink-muted"><tr>
              {['Title', 'Language', 'Sent', 'Instructor', 'Simulation', 'Review', 'Score', 'Robot', ''].map((h) => <th key={h} scope="col" className="px-3 py-2 font-semibold">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-line">
              {data.requests.map((r) => (
                <tr key={r.id} data-testid="request-row" className={r.superseded ? 'opacity-70' : ''}>
                  <td className="px-3 py-2.5"><p className="font-medium text-ink">{r.title}</p><p className="text-xs text-ink-muted">{r.classroomName} · revision {r.revisionNumber}{r.superseded ? ' · replaced by a newer revision' : ''}</p></td>
                  <td className="px-3 py-2.5">{r.language === 'blockly' ? 'Blockly' : 'Python'}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{new Date(r.submittedAt).toLocaleString()}</td>
                  <td className="px-3 py-2.5">{r.instructorName ?? 'Any instructor'}</td>
                  <td className="px-3 py-2.5"><Badge tone={r.simulation.ok ? 'ok' : 'danger'}>{r.simulation.ok ? 'PASS' : 'FAIL'}</Badge></td>
                  <td className="px-3 py-2.5"><Badge tone={reviewTone(r.reviewStatus)}>{REVIEW_LABEL[r.reviewStatus]}</Badge></td>
                  <td className="px-3 py-2.5 tabular-nums">{r.score === null ? '—' : `${r.score} / ${r.scoreMax}`}</td>
                  <td className="px-3 py-2.5"><Badge tone={executionTone(r.execution.status)}>{EXECUTION_LABEL[r.execution.status]}</Badge></td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <Button size="sm" variant="ghost" aria-expanded={openId === r.id} onClick={() => setOpenId(openId === r.id ? null : r.id)}>{openId === r.id ? 'Hide' : 'Details'}</Button>
                    <Link className="ml-1 text-sm font-semibold text-accent-ink underline underline-offset-4" to={openPath(r)} title="Open it in the editor. What you send next is a new revision.">Edit as new revision</Link>
                  </td>
                </tr>))}
            </tbody>
          </table>
          <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-3 py-2 text-sm text-ink-muted">
            <span>{data.total} request{data.total === 1 ? '' : 's'}</span>
            <span className="flex items-center gap-2"><Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>Page {page + 1} of {pages}<Button size="sm" variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button></span>
          </nav>
        </div>)}
      {missing && openId && <Alert tone="warn">This request could not be opened. It may belong to another account, or it was removed.</Alert>}
      {detail && openId && (
        <section aria-label="Request details" className="space-y-3 rounded-lg border border-line bg-surface p-4" data-testid="request-detail">
          <h2 className="text-base font-semibold text-ink">{detail.title}</h2>
          {detail.description && <p className="text-sm text-ink-muted whitespace-pre-wrap">{detail.description}</p>}
          {detail.feedback ? <Alert tone={detail.reviewStatus === 'REJECTED' ? 'danger' : detail.reviewStatus === 'CHANGES_REQUESTED' ? 'warn' : 'info'} title="Instructor feedback"><span className="whitespace-pre-wrap">{detail.feedback}</span></Alert>
            : <p className="text-sm text-ink-muted">No feedback has been published yet.</p>}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Robot execution history</h3>
            {detail.execution.history.length === 0 ? <p className="mt-1 text-sm text-ink-muted">Not requested. An Instructor decides separately whether a program may run on a robot.</p> : (
              <ul className="mt-1 space-y-1 text-sm">{detail.execution.history.map((h) => <li key={h.id}><Badge tone={executionTone(h.status)}>{EXECUTION_LABEL[h.status]}</Badge> <span className="text-ink-muted">{new Date(h.createdAt).toLocaleString()} · {h.physical ? 'real robot' : 'practice run (no real robot)'}{h.stepsDone !== null ? ` · ${h.stepsDone} steps` : ''}</span></li>)}</ul>)}
          </div>
          <details><summary className="cursor-pointer text-sm font-medium">Program as sent (read only)</summary><pre className="mt-2 max-h-72 overflow-auto rounded-md border border-line bg-sunken p-3 text-xs">{detail.source}</pre><p className="mt-1 font-mono text-xs text-ink-muted">SHA-256 {detail.sourceSha256}</p></details>
        </section>)}
    </div>
  );
}
