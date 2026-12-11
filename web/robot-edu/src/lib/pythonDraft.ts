/** Where the Python Lab keeps the unsaved program: one draft for practice, one per assignment. */
export const pythonDraftKey = (classroomAssignmentId = '') => (classroomAssignmentId ? `vista.pythonLab.draft.v1.${classroomAssignmentId}` : 'vista.pythonLab.draft.v1');
