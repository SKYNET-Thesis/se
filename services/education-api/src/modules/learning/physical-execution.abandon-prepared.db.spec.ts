import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { createDb, describeDb } from './db-test-support';
import { PhysicalExecutionService, PREFLIGHT_REJECTED_SESSION_STATE } from './physical-execution.service';

/**
 * Defect C1: abandonPrepared wrote control_sessions.state='preflight_failed', which control_sessions_state_check rejects (23514). The caller swallows the error,
 * so a rejected preflight left the reservation open (state 'created', experiment 'pending'). Real PostgreSQL, real service method.
 */
describeDb('PhysicalExecutionService.abandonPrepared against the real schema', () => {
  const db = createDb();
  afterAll(async () => { await db.$disconnect(); });

  it('closes a rejected reservation with a state the CHECK accepts, ends it, fails the experiment and records the reason', async () => {
    const sfx = randomUUID().slice(0, 8);
    const org = await db.organizations.create({ data: { name: `abandon-${sfx}`, type: 'institution', segment: 'education' } });
    const role = await db.roles.upsert({ where: { code: 'student' }, update: {}, create: { code: 'student', name: 'Student', scope: 'organization' } });
    const user = await db.users.create({ data: { full_name: 'Abandon Student', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: user.id, organization_id: org.id, role_id: role.id, status: 'active' } });
    const robot = await db.robots.create({ data: { serial_no: `abandon-${sfx}`, name: 'abandon robot', owner_organization_id: org.id } });
    const mode = await db.control_modes.upsert({ where: { code: 'blockly' }, update: {}, create: { code: 'blockly' } });
    const safety = await db.safety_profiles.create({ data: { name: `abandon-${sfx}`, max_speed_pct: 1, allowed_modes: ['blockly'] } });
    const session = await db.control_sessions.create({ data: { organization_id: org.id, membership_id: membership.id, robot_id: robot.id, mode_id: mode.id, safety_profile_id: safety.id, safety_profile_snapshot: {} } });
    const experiment = await db.learning_experiments.create({ data: { learner_user_id: user.id, method: 'blockly', execution_mode: 'real_robot', status: 'pending', control_session_id: session.id, input_snapshot: { runtimeStarted: false } } });

    const service = new PhysicalExecutionService(db as never, {} as never);
    await (service as unknown as { abandonPrepared(e: string, s: string, err: unknown): Promise<void> })
      .abandonPrepared(experiment.id, session.id, new ConflictException({ code: 'LOCAL_FAKE_RUNTIME_REQUIRED' }));

    const closed = await db.control_sessions.findUniqueOrThrow({ where: { id: session.id } });
    expect(closed.state).toBe(PREFLIGHT_REJECTED_SESSION_STATE);
    expect(closed.ended_at).not.toBeNull();
    expect(closed.metadata).toMatchObject({ preflightRejected: 'LOCAL_FAKE_RUNTIME_REQUIRED' });
    expect((await db.learning_experiments.findUniqueOrThrow({ where: { id: experiment.id } })).status).toBe('failed');
    expect(await db.learning_experiment_events.count({ where: { experiment_id: experiment.id, event_type: 'physical_preflight_rejected' } })).toBe(1);
  });
});
