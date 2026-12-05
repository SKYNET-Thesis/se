import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { desktopLabUri } from '../../lib/desktopLabLink';

export function DesktopLabLauncher({ classroomAssignmentId }: { classroomAssignmentId: string }) {
  const uri = desktopLabUri(classroomAssignmentId);
  const enabled = import.meta.env.VITE_VISTA_LAB_DEEP_LINK_ENABLED === 'true';
  const [showHelp, setShowHelp] = useState(false);
  useEffect(() => { setShowHelp(false); }, [classroomAssignmentId]);
  const returnTo = `/my-learning/${classroomAssignmentId}`;
  const download = `/download?returnTo=${encodeURIComponent(returnTo)}`;

  if (!uri) return null;
  return <section aria-label="VISTA Lab Station" className="mt-6 rounded-xl border border-line bg-surface p-5">
    <h2 className="text-base font-semibold text-ink">Mở VISTA Desktop</h2>
    <p className="mt-1 text-sm text-ink-muted">Bài thực hành này yêu cầu VISTA Desktop. Ứng dụng sẽ mở đúng bài tập; hãy đăng nhập bằng tài khoản Student của bạn nếu được yêu cầu.</p>
    <div className="mt-4 flex flex-wrap gap-3">
      <button type="button" disabled={!enabled} onClick={() => {
        setShowHelp(false);
        window.location.href = uri;
        window.setTimeout(() => { if (document.visibilityState === 'visible') setShowHelp(true); }, 1800);
      }} className="min-h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50">Mở VISTA Desktop</button>
    </div>
    {!enabled && <p role="status" className="mt-3 text-sm text-ink-muted">Cần cài hoặc cập nhật VISTA Desktop để mở bài từ Web. <Link className="font-semibold text-accent-ink underline" to={download}>Xem trang tải ứng dụng</Link>.</p>}
    {showHelp && <div role="status" className="mt-3 text-sm text-ink-muted">Không mở được ứng dụng? Hãy <Link className="font-semibold text-accent-ink underline" to={download}>cài hoặc cập nhật VISTA Desktop</Link>, rồi thử lại. Bài tập vẫn ở trên Web.</div>}
  </section>;
}
