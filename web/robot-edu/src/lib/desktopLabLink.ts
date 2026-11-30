const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function requiresDesktopLab(constraints: unknown, assignmentType?: string | null): boolean {
  const { kind, requiresDesktop } = constraints && typeof constraints === 'object' && !Array.isArray(constraints)
    ? constraints as { kind?: unknown; requiresDesktop?: unknown } : {};
  if (kind === 'knowledge_check') return false;
  return kind === 'physical_lab' || assignmentType === 'robot_lab' || requiresDesktop === true;
}

export function desktopLabUri(classroomAssignmentId: string): string | null {
  return UUID.test(classroomAssignmentId) ? `vista-lab://assignment/${classroomAssignmentId}` : null;
}

export function desktopLabReturnPath(value: string | null): string | null {
  if (!value) return null;
  const match = /^\/my-learning\/([^/?#]+)$/.exec(value);
  return match && UUID.test(match[1]) ? value : null;
}
