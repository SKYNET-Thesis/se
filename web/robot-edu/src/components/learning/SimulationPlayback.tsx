import { useEffect, useMemo, useState } from 'react';
import { PauseIcon, PlayIcon, RotateCcwIcon, SquareIcon } from 'lucide-react';
import { So101DigitalTwinViewer } from '../digital-twin/So101DigitalTwinViewer';
import { Button } from '../ui/Button';
import { poseAt, replayFrame, stepAt, type Trajectory } from '../../lib/simulationTrajectory';
import { SO101_NAMES } from '../digital-twin/so101Model';

const TICK_MS = 50;
const HOME = SO101_NAMES.map(() => 0);

/** SO-101 Digital Twin replaying a recorded MuJoCo run. It only reads the trajectory: it has no way to command a robot. */
export function SimulationPlayback({ trajectory, emptyText, fill = false, runId = '', workspace = false }: { /** Python Lab: light backdrop and the joint angles of the frame on screen. */ workspace?: boolean; trajectory: Trajectory | null; emptyText: string; /** The run the samples belong to: an identical program run again replays again. */ runId?: string; /** Size the model to its panel instead of a fixed height. */ fill?: boolean }) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [replayComplete, setReplayComplete] = useState(false);
  const duration = trajectory?.durationS ?? 0;

  // A new run starts playing from its first sample.
  const identity = trajectory ? `${runId}:${trajectory.durationS}:${trajectory.samples.length}:${trajectory.samples[trajectory.samples.length - 1].jointsDeg.join()}` : '';
  useEffect(() => { setTime(0); setReplayComplete(false); setPlaying(Boolean(identity)); }, [identity]);
  useEffect(() => {
    if (!playing) return undefined;
    const id = window.setInterval(() => setTime((t) => Math.min(duration, t + TICK_MS / 1000)), TICK_MS);
    return () => window.clearInterval(id);
  }, [playing, duration]);
  useEffect(() => { if (playing && time >= duration) { setPlaying(false); setReplayComplete(true); } }, [playing, time, duration]);

  const order = trajectory?.order ?? SO101_NAMES;
  const pose = trajectory ? poseAt(trajectory, time) : HOME;
  const poseKey = pose.join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const frame = useMemo(() => replayFrame(order, pose, 0), [poseKey]);
  const step = trajectory ? stepAt(trajectory, time) : null;

  const badge = <span className="rounded-md bg-warn-soft px-2 py-1 text-xs font-semibold text-warn">SIMULATION REPLAY · not live robot data</span>;
  const viewer = <So101DigitalTwinViewer frame={frame} fresh calibrated heightClass={fill ? 'h-full' : 'h-[300px] sm:h-[360px]'} poseReset={false} light={workspace} />;
  return (
    <section aria-label="SO-101 Digital Twin" className={`min-w-0 ${fill ? `flex h-full flex-col gap-1.5 ${workspace ? 'overflow-y-auto' : ''}` : 'space-y-2'}`} data-testid="simulation-playback">
      {fill ? (
        <div className="relative min-h-[130px] flex-1">{viewer}<div className="pointer-events-none absolute left-2 top-2">{badge}</div></div>
      ) : (<>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold text-ink">SO-101 Digital Twin</h2>{badge}</div>
        {viewer}
      </>)}
      {!trajectory ? <p className="text-sm text-ink-muted" data-testid="playback-empty">{emptyText}</p> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {playing
              ? <Button size="sm" variant="secondary" icon={<PauseIcon className="h-3.5 w-3.5" />} onClick={() => setPlaying(false)}>Pause</Button>
              : <Button size="sm" variant="primary" icon={<PlayIcon className="h-3.5 w-3.5" />} onClick={() => { if (time >= duration) setTime(0); setReplayComplete(false); setPlaying(true); }}>Play</Button>}
            <Button size="sm" variant="secondary" icon={<RotateCcwIcon className="h-3.5 w-3.5" />} onClick={() => { setTime(0); setReplayComplete(false); setPlaying(true); }}>Replay</Button>
            <Button size="sm" variant="ghost" icon={<SquareIcon className="h-3.5 w-3.5" />} onClick={() => { setPlaying(false); setReplayComplete(false); setTime(0); }}>Reset</Button>
            <input type="range" className="min-w-[8rem] flex-1 accent-accent" min={0} max={duration} step={0.05} value={time} aria-label="Playback position"
              onChange={(e) => { setPlaying(false); setTime(Number(e.target.value)); }} />
            <span className="text-xs tabular-nums text-ink-muted" data-testid="playback-time">{time.toFixed(1)} / {duration.toFixed(1)} s{step !== null ? ` · command ${step + 1}` : ''}</span>
          </div>
          <p role="status" data-testid="replay-status" className="text-xs text-ink-muted">
            {playing ? 'Simulation completed — replaying' : replayComplete ? 'Replay completed' : 'Simulation completed — replay paused'}
          </p>
          {workspace && (
            <details className="shrink-0 rounded-md border border-line text-xs" data-testid="joint-states">
              <summary className="cursor-pointer select-none px-2 py-1 font-medium text-ink">Joint states at this moment</summary>
              <table className="w-full tabular-nums"><tbody>{order.map((name, i) => (
                <tr key={name} className="border-t border-line"><th scope="row" className="px-2 py-0.5 text-left font-normal text-ink-muted">{name}</th><td className="px-2 py-0.5 text-right text-ink">{pose[i]!.toFixed(1)}°</td></tr>))}</tbody></table>
            </details>)}
          {trajectory.partial && <p className="text-xs text-danger">The simulation failed: the replay stops where the run stopped.</p>}
          {trajectory.truncated && <p className="text-xs text-ink-muted">This run is long: only its first {duration.toFixed(0)} seconds can be replayed.</p>}
        </>
      )}
    </section>
  );
}
