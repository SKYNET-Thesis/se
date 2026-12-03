import { createDb, createStudent, createWorld, describeDb, type Db } from './db-test-support';

/**
 * M9b on real PostgreSQL: the predicate shared by every converted authorization query honours the membership validity window [starts_at, ends_at).
 * The service queries themselves are exercised by the existing *.db.spec.ts suites and by the Python Lab end-to-end run.
 */
describeDb('membership validity window (M9b)', () => {
  let db: Db;
  beforeAll(() => { db = createDb(); });
  afterAll(async () => { await db.$disconnect(); });
  const PREDICATE = "m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())";
  const decide = async (id: string, organizationId?: string) => (await db.$queryRawUnsafe<Array<{ ok: boolean }>>(
    `SELECT EXISTS (SELECT 1 FROM public.memberships m WHERE m.id=$1::uuid AND ($2::uuid IS NULL OR m.organization_id=$2::uuid) AND ${PREDICATE}) AS ok`, id, organizationId ?? null))[0].ok;

  it('active/open-ended and active/in-window are allowed; expired, future, revoked, exact boundary and another organisation are denied', async () => {
    const w = await createWorld(db), other = await createWorld(db);
    const day = 86_400_000, now = Date.now();
    const mk = async (data: Record<string, unknown>) => { const s = await createStudent(db, w); await db.memberships.update({ where: { id: s.membership.id }, data }); return s.membership.id; };
    expect(await decide(await mk({ starts_at: new Date(now - day), ends_at: null }), w.org.id)).toBe(true);
    expect(await decide(await mk({ starts_at: new Date(now - 2 * day), ends_at: new Date(now + day) }), w.org.id)).toBe(true);
    expect(await decide(await mk({ starts_at: new Date(now - 2 * day), ends_at: new Date(now - 1000) }), w.org.id)).toBe(false); // expired
    expect(await decide(await mk({ starts_at: new Date(now + day), ends_at: null }), w.org.id)).toBe(false);                    // future
    expect(await decide(await mk({ starts_at: new Date(now - day), status: 'revoked' }), w.org.id)).toBe(false);                // revoked
    const boundary = await mk({ starts_at: new Date(now - 2 * day), ends_at: new Date(now + 1500) });
    expect(await decide(boundary, w.org.id)).toBe(true);
    await new Promise((r) => setTimeout(r, 1800));
    expect(await decide(boundary, w.org.id)).toBe(false);                                                                       // at/after ends_at
    const foreign = (await createStudent(db, other)).membership.id;                                                              // valid window, wrong organisation
    expect(await decide(foreign, other.org.id)).toBe(true);
    expect(await decide(foreign, w.org.id)).toBe(false);
  });
});
