import type { ExportRows } from './course-package';

/** Fixture for the Course Export tests: two modules, a Blockly and a Python practical template, a quiz with two questions, rubrics, media and a classroom copy that must stay out. */
export const IDS = {
  l1: '00000000-0000-4000-8000-0000000000a1', l2: '00000000-0000-4000-8000-0000000000a2',
  o1: '00000000-0000-4000-8000-0000000000b1', o2: '00000000-0000-4000-8000-0000000000b2',
  s1: '00000000-0000-4000-8000-0000000000c1', s2: '00000000-0000-4000-8000-0000000000c2', s3: '00000000-0000-4000-8000-0000000000c3',
  a1: '00000000-0000-4000-8000-0000000000d1', a2: '00000000-0000-4000-8000-0000000000d2', a3: '00000000-0000-4000-8000-0000000000d3',
  tBlockly: '00000000-0000-4000-8000-0000000000e1', tPython: '00000000-0000-4000-8000-0000000000e2', quiz: '00000000-0000-4000-8000-0000000000e3',
  q1: '00000000-0000-4000-8000-0000000000f1', q2: '00000000-0000-4000-8000-0000000000f2', v1: '00000000-0000-4000-8000-0000000000f3', v2: '00000000-0000-4000-8000-0000000000f4', v2b: '00000000-0000-4000-8000-0000000000f5',
  media: '00000000-0000-4000-8000-0000000000aa', foreign: '99999999-9999-4999-8999-999999999999', challenge: '88888888-8888-4888-8888-888888888888',
} as const;

const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, ...(body.length ? { next: { block: body[0] } } : {}) }] } });
export const WORKSPACE = start({ type: 'so101_home' });
export const CRITERIA = { version: 1, requiredOps: ['home'], endsAtHome: true, maxDurationS: 30 };

export function rows(): ExportRows {
  return {
    course: { title: 'Introduction to Robotics — SO-101', description: 'Learn robot programming.', tags: ['robotics', 'blockly'], level: { code: 'L1', title: 'Beginner' }, prerequisiteCourseCount: 0 },
    // Deliberately out of order: the package must sort by ordinal.
    lessons: [
      { id: IDS.l2, title: 'Python Level 2', content: { summary: 'Write Python.' }, ordinal: 2 },
      { id: IDS.l1, title: 'Blockly Level 1', content: { summary: 'Snap blocks.', hero: IDS.media }, ordinal: 1 },
    ],
    prerequisites: [{ lesson_id: IDS.l2, prerequisite_lesson_id: IDS.l1, required: true, minimum_score: 60 }],
    objectives: [
      { id: IDS.o1, lesson_id: IDS.l1, code: 'RD-M1-O1', description: 'Order blocks', ordinal: 1 },
      { id: IDS.o2, lesson_id: IDS.l2, code: 'RD-M2-O1', description: 'Call move_joint', ordinal: 1 },
    ],
    competencies: [{ objective_id: IDS.o1, code: 'SEQ', weight: 1 }],
    sections: [
      { id: IDS.s3, lesson_id: IDS.l2, title: 'Python basics', ordinal: 1, status: 'published' },
      { id: IDS.s2, lesson_id: IDS.l1, title: 'Second', ordinal: 2, status: 'published' },
      { id: IDS.s1, lesson_id: IDS.l1, title: 'First', ordinal: 1, status: 'published' },
    ],
    activities: [
      { id: IDS.a2, section_id: IDS.s1, title: 'Second activity', type: 'reading', ordinal: 2, required: true, content_ref: { kind: 'lesson_content', key: 'k2' }, content: { version: 1, blocks: [{ type: 'image', assetId: IDS.media }] }, status: 'published' },
      { id: IDS.a1, section_id: IDS.s1, title: 'First activity', type: 'reading', ordinal: 1, required: true, content_ref: { kind: 'lesson_content', key: 'k1' }, content: { version: 1, blocks: [{ type: 'paragraph', text: 'Hello' }] }, status: 'published' },
      { id: IDS.a3, section_id: IDS.s3, title: 'Practical', type: 'assignment', ordinal: 1, required: true, content_ref: { kind: 'assignment', id: IDS.tPython }, content: {}, status: 'published' },
    ],
    activityObjectives: [{ activity_id: IDS.a1, objective_id: IDS.o1 }],
    assignments: [
      { id: IDS.tBlockly, lesson_id: IDS.l1, title: 'Blockly 1 — Wave', instructions: 'Finish the wave.', allowed_blocks: [], learning_objectives: ['Order blocks', 7],
        constraints: { language: 'blockly', starterWorkspace: WORKSPACE, simulationCriteria: CRITERIA, templateId: IDS.foreign, attachments: { enabled: false } }, difficulty: 'easy', assignment_type: 'programming', pass_score: 60, grading_method: 'rubric', challenge_id: null, challenge_title: null },
      { id: IDS.tPython, lesson_id: IDS.l2, title: 'Python 1 — Pose', instructions: 'Move two joints.', allowed_blocks: [], learning_objectives: ['Use move_joint'],
        constraints: { language: 'python', starterCode: 'robot.home()\n', simulationCriteria: CRITERIA, hints: ['a', 'b', 'c'], hintsEnabled: true }, difficulty: null, assignment_type: null, pass_score: null, grading_method: null, challenge_id: null, challenge_title: null },
      { id: IDS.quiz, lesson_id: IDS.l1, title: 'Quiz 1', instructions: '', allowed_blocks: [], learning_objectives: [], constraints: { kind: 'knowledge_check', passPercent: 70 }, difficulty: null, assignment_type: 'quiz', pass_score: 70, grading_method: 'auto', challenge_id: null, challenge_title: null },
    ],
    rubric: [
      { assignment_id: IDS.tBlockly, title: 'Wave', description: null, max_points: 10, ordinal: 1, descriptors: ['Missing', 'Partial', 'Complete'] },
      { assignment_id: IDS.tPython, title: 'Safety', description: 'Stays in limits', max_points: 4, ordinal: 2, descriptors: null },
      { assignment_id: IDS.tPython, title: 'Sequence', description: null, max_points: 6, ordinal: 1, descriptors: null },
    ],
    questions: [{ id: IDS.q2, code: 'Q-2', lesson_id: IDS.l1, domain: 'robotics' }, { id: IDS.q1, code: 'Q-1', lesson_id: IDS.l1, domain: null }],
    versions: [
      { id: IDS.v1, question_id: IDS.q1, version_number: 1, type: 'single_choice', difficulty: 'easy', cognitive_level: 'remember', stem: 'What is a joint?', options: [{ id: 'a', text: 'A link' }, { id: 'b', text: 'A hinge' }], answer_key: { correct: ['b'] }, explanation: 'A hinge.', source_reference: null, status: 'published' },
      { id: IDS.v2, question_id: IDS.q2, version_number: 1, type: 'single_choice', difficulty: 'easy', cognitive_level: 'remember', stem: 'Old stem', options: [], answer_key: { correct: [] }, explanation: null, source_reference: null, status: 'archived' },
      { id: IDS.v2b, question_id: IDS.q2, version_number: 2, type: 'true_false', difficulty: 'medium', cognitive_level: 'understand', stem: 'Robots can think.', options: [], answer_key: { correct: false }, explanation: null, source_reference: 'Ch.1', status: 'published' },
    ],
    versionObjectives: [{ question_version_id: IDS.v1, objective_id: IDS.o1 }],
    quizQuestions: [
      { assignment_id: IDS.quiz, question_id: IDS.q2, question_version_id: IDS.v2b, ordinal: 2, points: 2 },
      { assignment_id: IDS.quiz, question_id: IDS.q1, question_version_id: IDS.v1, ordinal: 1, points: 3 },
    ],
    media: [{ id: IDS.media, original_filename: 'arm.png', mime_type: 'image/png', size_bytes: 1234 }],
  };
}
