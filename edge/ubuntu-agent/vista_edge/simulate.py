"""Deterministic kinematic MOCK simulation of a validated plan (no physics, no hardware). Engine name is reported honestly as 'mock'.
It replays every step against the joint limits and the speed limit with a fixed time step and reports the trajectory summary. A real MuJoCo run is a
separate engine (see docs); this module never claims it."""
import math

from . import plan as P

DT = 0.05


def simulate(plan):
    plan = P.validate_plan(plan)  # defence in depth: the simulator never accepts an unvalidated plan
    pose = {j: 0.0 for j in P.JOINT_LIMITS_DEG}
    grip, t, max_speed, ticks = 0.0, 0.0, 0.0, 0
    for s in plan['steps']:
        if s['op'] == 'wait':
            t += s['seconds']; continue
        if s['op'] == 'home':
            dur, target, g = P.HOME_S, {j: 0.0 for j in pose}, 0.0
        elif s['op'] == 'gripper':
            dur, target, g = s['duration_s'], dict(pose), s['percent']
        else:
            dur, target, g = s['duration_s'], {**pose, s['joint']: s['degrees']}, grip
        n = max(1, int(round(dur / DT)))
        start, g0 = dict(pose), grip
        for k in range(1, n + 1):
            a = k / n
            nxt = {j: start[j] + (target[j] - start[j]) * a for j in pose}
            for j, (lo, hi) in P.JOINT_LIMITS_DEG.items():
                if not (lo - 1e-9 <= nxt[j] <= hi + 1e-9) or not math.isfinite(nxt[j]):
                    raise P.PlanError('SIM_LIMIT', f'{j} left its limits during simulation')
                max_speed = max(max_speed, abs(nxt[j] - pose[j]) / DT)
            pose = nxt; grip = g0 + (g - g0) * a; ticks += 1
        t += dur
    return {'engine': 'mock', 'ok': True, 'steps': len(plan['steps']), 'duration_s': round(t, 3), 'ticks': ticks,
            'maxSpeedDegPerS': round(max_speed, 2), 'finalPose': {j: round(v, 3) for j, v in pose.items()}, 'finalGripperPercent': round(grip, 2)}
