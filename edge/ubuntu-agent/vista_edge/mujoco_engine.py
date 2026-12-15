"""Real MuJoCo simulation of a validated SO-101 plan (physics, joint limits, position servos, self-collision). Never touches hardware.

Model: the SO-101 URDF shipped with the web app (web/robot-edu/public/assets/so101, Apache-2.0, see its NOTICE). It is loaded unmodified except for a fixed `world`
link (so the base is welded), a position servo per joint and light joint damping, all added through MjSpec in memory. The model identity is `modelSha256`
(URDF + every mesh), reported in the result so a run can be replayed and compared (`stateDigest` is a hash chain over the six joint positions and the step count).

What it does NOT claim: no contact with a table or objects (self-collision only), no friction/gripper-grasp physics, no motor dynamics of the real STS3215 servos.
Collision rule: link pairs that touch by construction in the home pose are excluded (listed in `excluded`); any OTHER contact penetrating by more than 1 mm fails the run.
Every failure is explicit (`ok: false` with a code); the engine never falls back to anything else.
"""
import hashlib, math, os, re, struct, time
from pathlib import Path

import mujoco

from . import plan as P

JOINT_OF = {'shoulder_pan': 'Rotation', 'shoulder_lift': 'Pitch', 'elbow_flex': 'Elbow', 'wrist_flex': 'Wrist_Pitch', 'wrist_roll': 'Wrist_Roll'}
JAW = 'Jaw'
JAW_OPEN_RAD = math.radians(100.0)
KP, KV, DAMPING, ARMATURE = 30.0, 2.0, 0.2, 0.02
SETTLE_S = 0.4
TRACK_TOL_DEG = 3.0
PENETRATION_M = 0.001
SAMPLE_DT = 0.25
MAX_SAMPLES = 480
# Playback contract `vista.so101.trajectory.v1`: `trajectory` = [{t: simulation seconds, jointsDeg: [..]}], columns in `jointOrder`. The gripper column is the jaw angle
# in degrees. A failed run carries the samples up to where it stopped.
TRAJECTORY_SCHEMA = 'vista.so101.trajectory.v1'
PUBLIC_ORDER = ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll', 'gripper']
DEFAULT_MODEL_DIR = Path(__file__).resolve().parents[3] / 'web/robot-edu/public/assets/so101'


class SimError(Exception):
    def __init__(self, code, message): super().__init__(message); self.code = code; self.trajectory = []
    def as_dict(self):
        base = {'code': self.code, 'message': str(self)}
        return {**base, 'trajectorySchema': TRAJECTORY_SCHEMA, 'jointOrder': PUBLIC_ORDER, 'trajectory': self.trajectory} if self.trajectory else base


def _digest_next(prev_hex, qpos, steps):
    return hashlib.sha256(bytes.fromhex(prev_hex) + struct.pack('<6d', *[float(q) for q in qpos]) + struct.pack('<Q', int(steps))).hexdigest()


class Engine:
    def __init__(self, model_dir=None):
        d = Path(model_dir or os.environ.get('VISTA_SO101_MODEL_DIR') or DEFAULT_MODEL_DIR)
        urdf_path, meshes = d / 'urdf/so101_new_calib.urdf', d / 'meshes'
        if not urdf_path.is_file() or not meshes.is_dir():
            raise SimError('MODEL_MISSING', f'SO-101 model not found in {d} (set VISTA_SO101_MODEL_DIR)')
        raw = urdf_path.read_text()
        assets = {p.name: p.read_bytes() for p in sorted(meshes.glob('*.stl'))}
        h = hashlib.sha256(raw.encode())
        for name, blob in assets.items(): h.update(name.encode() + b'\0' + hashlib.sha256(blob).digest())
        self.model_sha256 = h.hexdigest()
        text = raw.replace('package://so_arm_description/meshes/', '')
        first = re.findall(r'<link name="(\w+)"', text)[0]
        text = re.sub(r'(<robot[^>]*>)', r'\1<mujoco><compiler meshdir="." balanceinertia="true" discardvisual="false"/></mujoco><link name="world"/>'
                      r'<joint name="world_fix" type="fixed"><parent link="world"/><child link="%s"/></joint>' % first, text, 1)
        spec = mujoco.MjSpec.from_string(text)
        spec.assets = assets
        for j in spec.joints:
            j.damping[0] = DAMPING; j.armature = ARMATURE
            a = spec.add_actuator(name=f'servo_{j.name}', target=j.name, trntype=mujoco.mjtTrn.mjTRN_JOINT)
            a.biastype = mujoco.mjtBias.mjBIAS_AFFINE; a.gainprm[0] = KP; a.biasprm[:3] = [0.0, -KP, -KV]
            a.ctrllimited = True; a.ctrlrange = [float(j.range[0]), float(j.range[1])]
        spec.option.integrator = mujoco.mjtIntegrator.mjINT_IMPLICITFAST
        # Pass 1: links that touch by construction in the home pose (their meshes overlap at the joints) are excluded from collision checking,
        # otherwise their stiff contact would fight the servos. Pass 2 compiles with those pairs excluded; any OTHER contact is a real collision.
        probe = spec.compile(); pd = mujoco.MjData(probe); mujoco.mj_forward(probe, pd)
        self.excluded = sorted({tuple(sorted(mujoco.mj_id2name(probe, mujoco.mjtObj.mjOBJ_BODY, int(probe.geom_bodyid[g])) for g in (c.geom1, c.geom2))) for c in pd.contact[:pd.ncon]})
        for i, (b1, b2) in enumerate(self.excluded): spec.add_exclude(name=f'home_touch_{i}', bodyname1=b1, bodyname2=b2)
        self.model = spec.compile()
        names = [mujoco.mj_id2name(self.model, mujoco.mjtObj.mjOBJ_JOINT, i) for i in range(self.model.njnt)]
        self.order = [JOINT_OF['shoulder_pan'], JOINT_OF['shoulder_lift'], JOINT_OF['elbow_flex'], JOINT_OF['wrist_flex'], JOINT_OF['wrist_roll'], JAW]
        if sorted(names) != sorted(self.order): raise SimError('MODEL_JOINTS', f'unexpected joints {names}')
        self.qadr = [int(self.model.jnt_qposadr[mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_JOINT, n)]) for n in self.order]
        self.aid = [mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_ACTUATOR, f'servo_{n}') for n in self.order]
        d0 = mujoco.MjData(self.model); mujoco.mj_forward(self.model, d0)
        if d0.ncon: raise SimError('MODEL_HOME_CONTACT', 'the model still has contacts in the home pose after exclusions')

    def _pairs(self, data, penetrating_only=True):
        out = set()
        for c in data.contact[:data.ncon]:
            if penetrating_only and c.dist > -PENETRATION_M: continue
            b1, b2 = (mujoco.mj_id2name(self.model, mujoco.mjtObj.mjOBJ_BODY, int(self.model.geom_bodyid[g])) for g in (c.geom1, c.geom2))
            out.add(tuple(sorted((b1, b2))))
        return out

    def _depths(self, pose):
        """{link pair: penetration depth in metres} for a pose given as {joint.pos: deg, gripper.pos: percent}. Kinematics only."""
        d = mujoco.MjData(self.model)
        values = [math.radians(pose[f'{j}.pos']) for j in JOINT_OF] + [JAW_OPEN_RAD * pose['gripper.pos'] / 100.0]
        for adr, value in zip(self.qadr, values):
            d.qpos[adr] = value
        mujoco.mj_forward(self.model, d)
        out = {}
        for c in d.contact[:d.ncon]:
            pair = tuple(sorted(mujoco.mj_id2name(self.model, mujoco.mjtObj.mjOBJ_BODY, int(self.model.geom_bodyid[g])) for g in (c.geom1, c.geom2)))
            out[pair] = max(out.get(pair, 0.0), -float(c.dist))
        return out

    def check_path(self, start, goal, samples=200):
        """Straight joint-space path from `start` to `goal`. A pair already touching at `start` (a resting arm folded on itself, where the collision
        meshes overlap) may stay touching but never deeper; any other penetration is a collision. No table or objects are modelled."""
        allowed = self._depths(start)
        for k in range(1, samples + 1):
            pose = {key: start[key] + (goal[key] - start[key]) * k / samples for key in goal}
            for pair, depth in self._depths(pose).items():
                if depth > PENETRATION_M and depth > allowed.get(pair, 0.0) + PENETRATION_M:
                    raise SimError('APPROACH_COLLISION', f'transit path: {" and ".join(pair)} collide at {100 * k / samples:.0f}% of the move')

    def simulate(self, plan, max_wall_s=20.0):
        plan = P.validate_plan(plan)  # the engine never runs an unvalidated plan
        m = self.model; d = mujoco.MjData(m); dt = m.opt.timestep
        target = [0.0] * 6; t0 = time.monotonic(); steps = 0
        digest = hashlib.sha256(f'vista.edge.mujoco.v1|{self.model_sha256}'.encode()).hexdigest()
        samples, collisions, step_reports, max_err = [], [], [], 0.0
        next_sample = 0.0

        def q_deg(): return [math.degrees(d.qpos[a]) for a in self.qadr]
        def advance(seconds, start, goal, tag):
            nonlocal steps, next_sample
            n = max(1, int(round(seconds / dt)))
            for k in range(1, n + 1):
                if time.monotonic() - t0 > max_wall_s: raise SimError('SIM_TIMEOUT', f'simulation exceeded {max_wall_s:g} s of wall time')
                a = k / n
                for i, aid in enumerate(self.aid): d.ctrl[aid] = start[i] + (goal[i] - start[i]) * a
                mujoco.mj_step(m, d); steps += 1
                if d.time >= next_sample and len(samples) < MAX_SAMPLES:
                    samples.append({'t': round(d.time, 3), 'jointsDeg': [round(v, 3) for v in q_deg()]}); next_sample += SAMPLE_DT
                if d.ncon:
                    new = self._pairs(d)
                    for pair in sorted(new):
                        if not any(c['pair'] == list(pair) for c in collisions): collisions.append({'pair': list(pair), 't': round(d.time, 3), 'step': tag})
                    if new: raise SimError('COLLISION', f'self-collision between {" and ".join(sorted(new)[0])} at t={d.time:.2f}s (step {tag + 1})')

        def sample_now():
            # the exact instant the run ended or stopped, so a replay finishes where the simulation did
            point = {'t': round(d.time, 3), 'jointsDeg': [round(v, 3) for v in q_deg()]}
            if samples and point['t'] <= samples[-1]['t']: return
            if len(samples) < MAX_SAMPLES: samples.append(point)

        def run_step(idx, s):
            nonlocal target, max_err, digest
            start = list(target)
            if s['op'] == 'wait':
                advance(s['seconds'], start, start, idx); return
            if s['op'] == 'home': goal, dur = [0.0] * 5 + [target[5]], P.HOME_S
            elif s['op'] == 'gripper': goal, dur = list(start), s['duration_s']; goal[5] = JAW_OPEN_RAD * s['percent'] / 100.0
            else:
                goal, dur = list(start), s['duration_s']; goal[list(JOINT_OF).index(s['joint'])] = math.radians(s['degrees'])
            advance(dur, start, goal, idx); target = goal
            advance(SETTLE_S, target, target, idx)  # let the servo settle, then compare against the commanded target
            err = max(abs(math.degrees(d.qpos[a]) - math.degrees(target[i])) for i, a in enumerate(self.qadr))
            max_err = max(max_err, err)
            if err > TRACK_TOL_DEG: raise SimError('TRACKING_ERROR', f'step {idx + 1} could not reach its target (error {err:.1f} deg > {TRACK_TOL_DEG} deg): blocked or out of reach')
            digest = _digest_next(digest, [d.qpos[a] for a in self.qadr], steps)
            step_reports.append({'step': idx, 'op': s['op'], 'endT': round(d.time, 3), 'errorDeg': round(err, 3), 'stateDigest': digest})

        try:
            for idx, s in enumerate(plan['steps']): run_step(idx, s)
        except SimError as error:
            sample_now(); error.trajectory = samples
            raise
        sample_now()
        fin = q_deg()
        return {'engine': 'mujoco', 'engineVersion': mujoco.__version__, 'ok': True, 'modelSha256': self.model_sha256, 'timestep': dt, 'mjSteps': steps,
                'simTime': round(d.time, 6), 'duration_s': round(d.time, 3), 'steps': len(plan['steps']), 'wallTimeS': round(time.monotonic() - t0, 3),
                'maxTrackingErrorDeg': round(max_err, 3), 'collisions': collisions, 'stateDigest': digest, 'stepReports': step_reports, 'trajectorySchema': TRAJECTORY_SCHEMA, 'jointOrder': PUBLIC_ORDER, 'trajectory': samples,
                'finalPose': dict(zip(['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll'], [round(v, 3) for v in fin[:5]])), 'finalGripperDeg': round(fin[5], 3)}
