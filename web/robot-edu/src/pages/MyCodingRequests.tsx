import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Alert } from '../components/ui/Alert';
import { CodingRequestDetail } from '../components/learning/CodingRequestDetail';
import { StatusBadge } from '../components/ui/StatusBadge';
import type { StatusKey } from '../components/ui/statusTones';
import { instructorCell } from '../lib/codingStudioModel';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { useMediaQuery } from '../components/ui/SplitPane';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError } from '../lib/api';
import { EXECUTION_LABEL, REVIEW_LABEL, codingStudioApi, type CodingRequestList, type CodingRequestRow, type CodingRequestStudentDetail, type ExecutionStatus, type ReviewStatus } from '../lib/codingStudioApi';

const PAGE = 20;
const REVIEW_KEY: Record<ReviewStatus, StatusKey> = { SUBMITTED: 'awaitingReview', UNDER_REVIEW: 'inProgress', CHANGES_REQUESTED: 'notPassed', REVIEWED: 'evaluated', REJECTED: 'notPassedFinal' };
const EXECUTION_KEY: Record<ExecutionStatus, StatusKey> = { NOT_REQUESTED: 'none', APPROVED: 'awaitingReview', QUEUED: 'inProgress', RUNNING: 'inProgress', COMPLETED: 'completed', FAILED: 'notPassedFinal', EXPIRED: 'pastDue', CANCELLED: 'closed' };
const COLUMNS = ['Title', 'Language', 'Sent', 'Instructor', 'Simulation', 'Review', 'Score', 'Robot', 'Actions'];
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
  const [detailLoading, setDetailLoading] = useState(false);
  const panel = useRef<HTMLElement | null>(null);
  const wide = useMediaQuery('(min-width: 768px)');   // one layout at a time, so the details exist once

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
    setMissing(false); setDetail(null); setDetailLoading(true);
    codingStudioApi.mineOne(token, openId).then((d) => { if (alive) setDetail(d); }).catch(() => { if (alive) { setDetail(null); setMissing(true); } }).finally(() => { if (alive) setDetailLoading(false); });
    return () => { alive = false; };
  }, [token, openId]);
  // Opening a request brings its details into view: they open right under the row, never somewhere below the fold.
  useEffect(() => { if (openId && (detail || detailLoading)) panel.current?.scrollIntoView?.({ block: 'nearest' }); }, [openId, detail, detailLoading]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  const rows = data?.requests ?? [];
  const openInTable = openId !== null && rows.some((r) => r.id === openId);
  const toggle = (id: string) => setOpenId(openId === id ? null : id);
  const detailPanel = (id: string) => <section ref={panel} id={`request-panel-${id}`} className="rounded-lg border border-line bg-surface"><CodingRequestDetail detail={detail} loading={detailLoading} error={missing ? 'This request could not be opened. It may belong to another account, or it was removed.' : null} /></section>;
  const actions = (r: CodingRequestRow) => (
    <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      <Button size="sm" variant="secondary" aria-expanded={openId === r.id} aria-controls={`request-panel-${r.id}`} onClick={() => toggle(r.id)}>{openId === r.id ? 'Hide' : 'Details'}</Button>
      <Link className="whitespace-nowrap text-sm font-semibold text-accent-ink underline underline-offset-4" to={openPath(r)} title="Your submitted version is kept as it is. This opens its program in the editor, and what you send next becomes a new revision that is reviewed again.">Create new revision</Link>
    </span>);
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4" data-testid="my-coding-requests">
      <PageHeader title="My Requests" description="Programs you sent to an Instructor from Coding Studio. They are separate from your assignments and do not change your course progress or grades."
        actions={<><Link className="text-sm font-semibold text-accent-ink underline underline-offset-4" to="/python-lab">Python Lab</Link><Link className="text-sm font-semibold text-accent-ink underline underline-offset-4" to="/blockly-lab">Blockly Lab</Link></>} />
      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error && <LoadingState />}
      {data && rows.length === 0 && <EmptyState title="No requests yet" description="Run a program in Coding Studio, then choose Submit for Review." />}
      {data && rows.length > 0 && (
        <div className="rounded-lg border border-line bg-surface">
          {wide ? <div className="overflow-x-auto">
            <table className="w-full min-w-[60rem] table-fixed text-sm">
              <colgroup><col className="w-[26%]" /><col className="w-[7%]" /><col className="w-[12%]" /><col className="w-[14%]" /><col className="w-[8%]" /><col className="w-[11%]" /><col className="w-[7%]" /><col className="w-[9%]" /><col className="w-[16rem]" /></colgroup>
              <thead className="bg-sunken text-left text-xs uppercase tracking-wide text-ink-muted"><tr>
                {COLUMNS.map((h) => <th key={h} scope="col" className={`px-3 py-2 font-semibold ${h === 'Actions' ? 'text-right' : ''}`}>{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => {
                  const who = instructorCell(r);
                  return (
                    <Fragment key={r.id}>
                      <tr data-testid="request-row" className={`align-top ${r.superseded ? 'opacity-70' : ''}`}>
                        <td className="px-3 py-3"><p className="break-words font-medium text-ink">{r.title}</p><p className="text-xs text-ink-muted">{r.classroomName} · revision {r.revisionNumber}{r.superseded ? ' · replaced by a newer revision' : ''}</p></td>
                        <td className="px-3 py-3 whitespace-nowrap">{r.language === 'blockly' ? 'Blockly' : 'Python'}</td>
                        <td className="px-3 py-3 text-xs text-ink-muted">{new Date(r.submittedAt).toLocaleString()}</td>
                        <td className="px-3 py-3"><p className="break-words">{who.sentTo}</p>{who.reviewedBy && <p className="text-xs text-ink-muted">Reviewed by {who.reviewedBy}</p>}</td>
                        <td className="px-3 py-3"><StatusBadge status={r.simulation.ok ? 'passed' : 'submittedCheckFailed'}>{r.simulation.ok ? 'PASS' : 'FAIL'}</StatusBadge></td>
                        <td className="px-3 py-3"><StatusBadge status={REVIEW_KEY[r.reviewStatus]}>{REVIEW_LABEL[r.reviewStatus]}</StatusBadge></td>
                        <td className="px-3 py-3 whitespace-nowrap tabular-nums">{r.score === null ? '—' : `${r.score} / ${r.scoreMax}`}</td>
                        <td className="px-3 py-3"><StatusBadge status={EXECUTION_KEY[r.execution.status]}>{EXECUTION_LABEL[r.execution.status]}</StatusBadge></td>
                        <td className="px-3 py-3 text-right">{actions(r)}</td>
                      </tr>
                      {openId === r.id && <tr><td colSpan={COLUMNS.length} className="bg-sunken/40 p-3">{detailPanel(r.id)}</td></tr>}
                    </Fragment>);
                })}
              </tbody>
            </table>
          </div>
          : <ul className="divide-y divide-line" aria-label="Requests">
            {rows.map((r) => {
              const who = instructorCell(r);
              return (
                <li key={r.id} data-testid="request-card" className={`space-y-2 p-3 ${r.superseded ? 'opacity-70' : ''}`}>
                  <p className="break-words font-medium text-ink">{r.title}</p>
                  <p className="text-xs text-ink-muted">{r.classroomName} · {r.language === 'blockly' ? 'Blockly' : 'Python'} · revision {r.revisionNumber} · {new Date(r.submittedAt).toLocaleString()}</p>
                  <p className="text-xs text-ink-muted">Sent to {who.sentTo}{who.reviewedBy ? ` · reviewed by ${who.reviewedBy}` : ''}</p>
                  <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <StatusBadge status={r.simulation.ok ? 'passed' : 'submittedCheckFailed'}>Simulation {r.simulation.ok ? 'PASS' : 'FAIL'}</StatusBadge>
                    <StatusBadge status={REVIEW_KEY[r.reviewStatus]}>{REVIEW_LABEL[r.reviewStatus]}</StatusBadge>
                    <StatusBadge status={EXECUTION_KEY[r.execution.status]}>Robot: {EXECUTION_LABEL[r.execution.status]}</StatusBadge>
                    <span className="whitespace-nowrap text-sm tabular-nums">{r.score === null ? 'No score' : `${r.score} / ${r.scoreMax}`}</span>
                  </p>
                  {actions(r)}
                  {openId === r.id && detailPanel(r.id)}
                </li>);
            })}
          </ul>}
          <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-3 py-2 text-sm text-ink-muted">
            <span>{data.total} request{data.total === 1 ? '' : 's'}</span>
            <span className="flex items-center gap-2"><Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>Page {page + 1} of {pages}<Button size="sm" variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button></span>
          </nav>
        </div>)}
      {openId && !openInTable && detailPanel(openId)}
    </div>
  );
}
