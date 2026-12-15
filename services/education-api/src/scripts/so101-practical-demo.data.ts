import type { RoboticsBlock, RoboticsLesson, RoboticsQuestion } from './robotics-fundamentals.data';

/**
 * "Introduction to Robotics Programming — SO-101 Demo": a four-module learning path on the existing course → module → section → activity model.
 * Level 1 is Blockly, Level 2 is Python, and both go through the same MuJoCo simulation and the same Instructor review.
 *
 * Only what the platform really supports is taught: the VISTA Robot API is home(), move_joint(joint, degrees, duration_s), open_gripper(), close_gripper() and
 * wait(seconds) (edge/ubuntu-agent/vista_edge/_child.py), limits and timing are those of python-plan.ts, and the Blockly blocks are the so101_* blocks.
 * There is no Cartesian move, no camera and no object model, so the "pick and place" practical is a scripted joint sequence, never an object grasp.
 * Nothing here is a reference solution: students can read every string in this file. Reference solutions live only in the spec that proves each practical is solvable.
 * Simulation criteria use the version-1 schema of python-evaluation.ts.
 */
export type DemoBlock = RoboticsBlock;

export interface DemoModule { title: string; summary: string; lessons: RoboticsLesson[]; quiz?: { title: string; passPercent: number; questions: RoboticsQuestion[] } }
export interface DemoRubricCriterion { title: string; description: string; maxPoints: number }
export interface DemoPractical {
  /** Stable key used for idempotent delivery. Never shown to students. */
  key: string;
  language: 'python' | 'blockly';
  /** Index into DEMO_MODULES that owns the assignment. */
  moduleIndex: number;
  title: string;
  description: string;
  instructions: string;
  objectives: string[];
  hints: string[];
  starterCode?: string;
  starterWorkspace?: Record<string, unknown>;
  simulationCriteria: Record<string, unknown>;
  rubric: DemoRubricCriterion[];
  /** Applied to the classroom delivery (never to the template row). The instructor can change them in the Assignment Editor. */
  submission: { maxAttempts: number; passScore: number; grading: 'manual'; attachments: false };
}

const h = (text: string): DemoBlock => ({ type: 'heading', text });
const p = (text: string): DemoBlock => ({ type: 'paragraph', text });
const list = (...items: string[]): DemoBlock => ({ type: 'bullet_list', items });
const steps = (...items: string[]): DemoBlock => ({ type: 'numbered_list', items });
const code = (...lines: string[]): DemoBlock => ({ type: 'code', text: lines.join('\n') });
const lesson = (title: string, objective: string, ...blocks: DemoBlock[]): RoboticsLesson => ({ title, objective, blocks });
const single = (c: string, lessonIndex: number, stem: string, options: string[], answer: number, explanation: string): RoboticsQuestion => ({ code: c, lesson: lessonIndex, type: 'single_choice', stem, options, answer, explanation });
const trueFalse = (c: string, lessonIndex: number, stem: string, answer: boolean, explanation: string): RoboticsQuestion => ({ code: c, lesson: lessonIndex, type: 'true_false', stem, options: ['True', 'False'], answer: answer ? 0 : 1, explanation });

export const DEMO_COURSE = {
  title: 'Introduction to Robotics Programming — SO-101 Demo',
  description: 'Learn to program the SO-101 arm in two levels: Blockly blocks first, then Python. Every program is evaluated in a MuJoCo simulation, reviewed by your instructor, and only then may be shown on the real robot by authorised staff.',
  level: 'BEGINNER' as const,
  tags: ['SO-101', 'Blockly', 'Python', 'Simulation'],
};

// ---- Blockly starter workspaces (blocks of web/robot-edu/src/components/studio/blocklyConfig.ts; the server regenerates Python from them) ----
type Fields = Record<string, string | number>;
const block = (type: string, fields?: Fields) => ({ type, ...(fields ? { fields } : {}) });
/** so101_start followed by a chain of blocks, in Blockly's serialization format. */
export const blocklyWorkspace = (...chain: Array<ReturnType<typeof block>>): Record<string, unknown> => {
  let next: Record<string, unknown> | undefined;
  for (const b of [...chain].reverse()) next = { ...b, ...(next ? { next: { block: next } } : {}) };
  return { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 40, y: 40, ...(next ? { next: { block: next } } : {}) }] } };
};

export const DEMO_MODULES: DemoModule[] = [
  {
    title: 'Robot Fundamentals',
    summary: 'Meet the SO-101 arm: its joints and gripper, how a movement is described in degrees, and the safety rules that apply before a program ever reaches a robot.',
    lessons: [
      lesson('Introduction to the SO-101', 'Name the parts of the SO-101 arm and say what a program can control',
        h('A small robot arm for learning'),
        p('The SO-101 is a desktop robot arm. A program controls five joints and one gripper. Each joint is a motor that turns one part of the arm; the gripper opens and closes.'),
        p('In this course you never control the real arm directly. You write a program, run it in a MuJoCo simulation, watch the Digital Twin replay it, and submit it. Your instructor reviews it, and only authorised staff can decide to show an approved program on the real robot.'),
        list('Five joints: shoulder_pan, shoulder_lift, elbow_flex, wrist_flex, wrist_roll', 'One gripper: open or closed', 'One safe starting pose: Home')),
      lesson('Robot joints and the gripper', 'Match each joint name to the movement it makes',
        h('What each joint does'),
        list('shoulder_pan turns the whole arm left and right', 'shoulder_lift raises and lowers the upper arm', 'elbow_flex bends the elbow', 'wrist_flex tilts the hand up and down', 'wrist_roll twists the hand'),
        p('The gripper is not a joint with an angle in this course: you open it or close it.'),
        p('Joint names are text and must be spelled exactly. A misspelled name is rejected with UNKNOWN_JOINT.')),
      lesson('Coordinates and joint movement', 'Describe a movement as a joint, an angle in degrees and a duration',
        h('Joint space'),
        p('The VISTA Robot API moves one joint at a time to an angle in degrees, over a number of seconds. Zero degrees is the Home position of that joint.'),
        code('robot.move_joint("shoulder_pan", 20, 2)   # turn 20 degrees in 2 seconds'),
        h('Limits that are always checked'),
        list('shoulder_pan, shoulder_lift, elbow_flex and wrist_flex: −90 to 90 degrees', 'wrist_roll: −150 to 150 degrees', 'One move lasts 0.5 to 10 seconds and no joint may move faster than 60 degrees per second', 'A program has at most 200 commands and lasts at most 120 seconds'),
        p('Nothing is corrected for you: a target outside its limits is rejected with OUT_OF_RANGE, not shortened.')),
      lesson('Robot safety concepts', 'Explain why simulation, instructor approval and STOP are separate safeguards',
        h('Three separate safeguards'),
        steps('Limits: every command is checked against the joint limits, the speed limit and the time limit before anything moves.', 'Simulation: a program must complete in MuJoCo without collision before it can be submitted.', 'Approval: running a program on the real robot is a different decision. An instructor approves one submitted program, and an operator starts it on VISTA Desktop.'),
        p('A passing simulation never authorises the real robot. Students do not start, arm or connect the real robot. If a robot ever moves unexpectedly during a demonstration, the operator presses STOP.')),
    ],
    quiz: {
      title: 'Robot fundamentals check',
      passPercent: 60,
      questions: [
        single('DEMO-RB-Q1', 0, 'How many joints, not counting the gripper, can a VISTA program control on the SO-101?', ['3', '5', '6', '7'], 1, 'Five joints: shoulder_pan, shoulder_lift, elbow_flex, wrist_flex and wrist_roll. The gripper is separate.'),
        trueFalse('DEMO-RB-Q2', 2, 'In the VISTA Robot API, joint angles are given in degrees.', true, 'move_joint takes the target angle in degrees and a duration in seconds.'),
        single('DEMO-RB-Q3', 1, 'Which of these is a valid joint name?', ['base', 'arm_1', 'shoulder_pan', 'wrist'], 2, 'Only the five names in the Robot API exist; any other name is rejected with UNKNOWN_JOINT.'),
        single('DEMO-RB-Q4', 2, 'A program asks elbow_flex to move to 120 degrees. What happens?', ['The robot moves there anyway', 'The target is shortened to 90 degrees', 'The program is rejected with OUT_OF_RANGE', 'The command is skipped silently'], 2, 'Targets are never clamped or repaired. The limit for elbow_flex is −90 to 90 degrees.'),
        trueFalse('DEMO-RB-Q5', 3, 'A program that passes the simulation can be run on the real robot by the student who wrote it.', false, 'Students never start the real robot. An instructor approves a submitted program and an operator runs it.'),
        single('DEMO-RB-Q6', 3, 'Who decides that a submitted program may be shown on the real SO-101?', ['The student who wrote it', 'The simulation result alone', 'The instructor, after reviewing the submission', 'Anyone with the link to the assignment'], 2, 'Grading and physical approval are two separate instructor steps, and an operator performs the run.'),
      ],
    },
  },
  {
    title: 'Blockly Programming — Level 1',
    summary: 'Build robot programs by snapping blocks together: move a joint, use the gripper, wait, repeat and return Home. Run the program in simulation and read the evaluation.',
    lessons: [
      lesson('The Blockly workspace', 'Find the Start block, the toolbox and the Generated Python panel',
        h('Where programs begin'),
        p('Every Blockly program starts with the Start block. Blocks that you attach below it run from top to bottom. Blocks that are not attached to Start are ignored.'),
        p('The Generated Python panel shows the Python that your blocks produce. It is read-only, and it is exactly the program that the simulation runs.'),
        list('Drag a block from the toolbox and snap it under the previous block', 'Change a number or a joint by clicking the field of the block', 'Delete a block with the Delete key')),
      lesson('Moving joints', 'Move one joint to an angle over a chosen time',
        h('The Move joint block'),
        p('The Move joint block has three fields: the joint, the angle in degrees and the seconds. The limits from Robot Fundamentals apply, and a value outside them stops the program from running.'),
        code('# The Python behind a Move joint block', 'robot.move_joint("shoulder_pan", 20, 2)'),
        p('Try changing only the angle and run again. Compare the two Digital Twin replays.')),
      lesson('Opening and closing the gripper', 'Use the gripper blocks to open and close the hand',
        h('Gripper blocks'),
        p('Open gripper and Close gripper each take one second. They have no fields: the gripper is either fully open or fully closed.'),
        code('robot.open_gripper()', 'robot.close_gripper()'),
        p('A program that ends with the gripper open is different from one that ends closed. Some practicals check which one you chose.')),
      lesson('Sequence, wait and repeat', 'Order blocks in time and pause between them',
        h('Order matters'),
        p('Blocks run in the order they are attached. Swapping two blocks changes the movement.'),
        p('Wait pauses for a number of seconds (more than 0 and up to 30). Repeat runs the blocks inside it a number of times, from 1 to 50.'),
        code('robot.open_gripper()', 'robot.wait(1)', 'robot.close_gripper()'),
        p('A program may not exceed 200 commands or 120 seconds in total, repeats included.')),
      lesson('Return to Home, Run & Evaluate and Submit', 'Finish a program at Home, run it in simulation and submit the run',
        h('A complete Level 1 program'),
        steps('Build your blocks under Start and end with the Home block when the task asks you to return', 'Press Run & Evaluate: the simulation runs and the Digital Twin replays it', 'Read the evaluation: each check shows what was expected and what the simulation measured', 'Fix your blocks and run again until the result is PASS, then submit that run'),
        p('Running never submits. Submit is a separate step with its own confirmation, and you can only submit a run that you made and that completed.')),
    ],
  },
  {
    title: 'Python Programming — Level 2',
    summary: 'Write the same robot programs as Python text. Learn each robot command, then use variables, loops and functions to avoid repeating yourself.',
    lessons: [
      lesson('From blocks to Python', 'Read the Python that a Blockly program generates',
        h('The same program, in text'),
        p('Level 1 programs are Python in disguise. Open the Generated Python panel in the Blockly Lab: every block is one line starting with robot.'),
        code('robot.home()', 'robot.move_joint("shoulder_pan", 20, 2)', 'robot.open_gripper()'),
        p('In the Python Lab you write these lines yourself. The simulation, the limits and the evaluation are exactly the same.')),
      lesson('robot.move_joint()', 'Move one joint with correct arguments',
        h('Joint, degrees, seconds'),
        code('robot.move_joint("elbow_flex", -25, 3)'),
        p('The three arguments are the joint name (text), the target angle in degrees (number) and the duration in seconds (number, 0.5 to 10). The robot starts every program at Home, and each move starts from where the previous move left that joint.'),
        p('Speed is the change in angle divided by the duration. A move of 80 degrees in 1 second is 80 degrees per second, which is above the limit of 60 and is rejected with TOO_FAST. Give it more time.')),
      lesson('robot.open_gripper() and robot.close_gripper()', 'Control the gripper and know how it ends',
        h('Gripper commands'),
        code('robot.open_gripper()      # opens fully, takes 1 second', 'robot.close_gripper()     # closes fully, takes 1 second'),
        p('Both commands accept an optional duration in seconds, for example robot.open_gripper(2). There is no partial opening in this course: the gripper is open or closed.'),
        p('The gripper starts closed. A program that never calls open_gripper() ends with a closed gripper.')),
      lesson('robot.wait() and robot.home()', 'Pause the program and return to the safe pose',
        h('Pausing and going Home'),
        code('robot.wait(1.5)   # pause 1.5 seconds', 'robot.home()       # every joint back to 0, takes 3 seconds'),
        p('wait() takes a number of seconds above 0 and up to 30. home() moves every joint to zero at once. Ending a program with home() leaves the robot in a known pose, which is also how the evaluation recognises that you came back.'),
        robotApi()),
      lesson('Variables, loops and functions for robot programs', 'Remove repetition with a variable, a loop or a function',
        h('Write it once'),
        p('If you repeat the same three lines, put them in a function. Parameters let each call use different values.'),
        code('def pose(pan, lift):', '    robot.move_joint("shoulder_pan", pan, 2)', '    robot.move_joint("shoulder_lift", lift, 2)', '', 'pose(20, 15)', 'robot.home()'),
        p('A for loop repeats a block. Every robot command inside it still counts towards the limit of 200 commands.'),
        code('for number in range(2):', '    robot.open_gripper()', '    robot.wait(1)', '    robot.close_gripper()')),
      lesson('Reading the simulation evaluation', 'Explain what each check of an evaluation means',
        h('PASS, FAIL and Not evaluated'),
        list('PASS: every check of the assignment holds in the MuJoCo run', 'FAIL: at least one check does not hold; the evaluation shows which one, what was expected and what was measured', 'Not evaluated: the run cannot be judged, for example it did not complete or the assignment has no checks'),
        p('A run that completes without error is not the same as a run that passes. Completing only means the program was valid and MuJoCo ran it. The checks decide whether you solved the task.')),
    ],
  },
  {
    title: 'Practical Robotics',
    summary: 'Plan a pick-and-place movement, simulate and evaluate it, submit it for review, and see how an approved program is shown on the real robot by authorised staff.',
    lessons: [
      lesson('Planning a pick-and-place sequence', 'Write a pick-and-place movement as a plan of joint moves',
        h('Plan before you code'),
        p('This robot API moves joints; it does not see objects. A pick and place here is a choreographed sequence: reach, open, lower, close, lift, turn, lower, open, close and return Home.'),
        p('Write the plan as plain sentences first. For each step note the joint, the angle and the time. Check each angle against its limit and each move against the speed limit before you write any code.'),
        code('# Plan', '# 1 open the gripper', '# 2 turn to the pick side', '# 3 lower the arm, close the gripper', '# 4 raise, turn to the place side', '# 5 lower, open the gripper', '# 6 close the gripper and go Home')),
      lesson('Programming exercise and simulation evaluation', 'Run a practical, read its checks and improve it',
        h('Iterate with the evaluation'),
        steps('Open the practical from Assignments and read its objectives', 'Write or complete the program', 'Run & Evaluate and watch the Digital Twin', 'Open the checks, fix what failed and run again'),
        p('The Digital Twin replays the recorded simulation. It is a replay, not live robot data. After you edit your program, run again: the replay you see belongs to the older version.')),
      lesson('Submit and Instructor review', 'Submit a run and know what your instructor sees',
        h('From run to review'),
        p('Submit sends the exact program and the simulation run you made. Your instructor sees your code, the Digital Twin replay and the evaluation, and grades the submission with the rubric.'),
        p('Grading is one instructor decision. Approving a program for the real robot is a separate one: it freezes a copy of the program, so later changes by anyone do not alter what was approved.')),
      lesson('Physical demonstration result', 'Follow an approved program through to its result on the real robot',
        h('What you can see'),
        p('If your instructor approves your program for a physical demonstration, an operator starts it on the real SO-101 using VISTA Desktop. You do not start, arm, connect or stop the robot.'),
        p('On the assignment page the Physical demonstration section shows the state: not requested, approved and waiting for the operator, starting, running, completed, failed, stopped, not started in time or cancelled. It shows what the system recorded, and it is separate from your simulation result.')),
      lesson('Physical Robot Demonstration (instructor-led)', 'Explain what a real SO-101 run shows, compare it with the simulation, and record what you observed',
        h('Learning objectives'),
        list('Describe what the instructor will run on the real SO-101 and why that program was chosen.', 'State what you expect the arm to do, step by step, before you watch.', 'Compare what you see on the real arm with the simulated replay, and name one difference.', 'Explain who authorises, starts and can stop the run.'),
        h('What this session is'),
        p('Your instructor shows a program running on the real SO-101. You watch and learn. You do not write, start, arm, connect or stop anything on the real robot in this lesson. The program was run in the MuJoCo simulation first, reviewed by the instructor and approved for this demonstration; the run is then started by an operator using VISTA Desktop. A passing simulation never authorises the real robot, so the approval and the operator are separate steps.'),
        h('The experiment'),
        p('The demonstrated program uses only the commands you already know: robot.home(), robot.move_joint() with a small angle, and robot.home() again. Open the simulated replay of the same program on the assignment page or on the projector, so you can compare it with the real arm.'),
        h('Expected behaviour'),
        steps('The arm starts at its rest pose.', 'One joint turns slowly to the planned angle, in the planned time.', 'The arm returns to the rest pose and stops.', 'VISTA Desktop shows COMPLETED, with an execution identifier.'),
        p('If anything looks wrong, the operator presses STOP. The arm stops and VISTA Desktop shows STOPPED. A stopped run is a valid result and is recorded like any other: it is not hidden or repeated silently.'),
        h('Watch the instructor video'),
        p('Your instructor attaches the recording of the real SO-101 run to this lesson as a video activity. Watch it after the live demonstration, and pause it at each step of the expected behaviour above.'),
        h('What to observe and write down'),
        list('The execution identifier and the final status shown in VISTA Desktop (your instructor reads them out).', 'The order in which the joints moved, compared with the simulated replay.', 'Whether the arm ended at the rest pose.', 'What the measured movement on the Digital Twin looked like, and how it differs from the simulation replay.'),
        h('Reflection'),
        list('Which part of the real movement matched the simulation, and which part did not?', 'Why must the simulation, the instructor approval and the operator be three separate steps?', 'What would you change in your own program after watching the real arm?'),
        p('Write two or three sentences for each question in your reflection field on your assignment page. The reflection is read by your instructor together with your simulation result.')),
    ],
  },
];

function robotApi(): DemoBlock { return { type: 'robot_api' }; }

const rubric = (...criteria: Array<[string, string, number]>): DemoRubricCriterion[] => criteria.map(([title, description, maxPoints]) => ({ title: `${title} (proposed)`, description, maxPoints }));
const SUBMISSION = { maxAttempts: 3, passScore: 60, grading: 'manual', attachments: false } as const;

export const DEMO_PRACTICALS: DemoPractical[] = [
  {
    key: 'blockly-wave',
    language: 'blockly',
    moduleIndex: 1,
    title: 'Blockly 1 — Wave the Arm and Return Home',
    description: 'Complete a block program so the SO-101 turns, tilts its wrist and comes back to the Home pose.',
    instructions: [
      'The Start block already holds the first two steps. Finish the program so the robot does the following, in this order:',
      '1. Move to the Home position (done).',
      '2. Turn shoulder_pan to 30 degrees over 2 seconds (done).',
      '3. Tilt wrist_flex to −20 degrees over 2 seconds.',
      '4. Wait 1 second.',
      '5. Return to the Home position.',
      '',
      'Press Run & Evaluate. Watch the Digital Twin, read the checks and fix your blocks until the result is PASS, then submit that run.',
    ].join('\n'),
    objectives: ['Move joints with the Move joint block', 'Order blocks in a sequence with a wait', 'End a program at the Home pose'],
    hints: ['Look at the checks of a failed run: they say which joint ended where.', 'Blocks run top to bottom. What must be the last block if the robot has to end at Home?', 'The wrist joint is called wrist_flex. A negative angle tilts it the other way.'],
    starterWorkspace: blocklyWorkspace(block('so101_home'), block('so101_move_joint', { JOINT: 'shoulder_pan', ANGLE: 30, SECONDS: 2 })),
    simulationCriteria: { version: 1, requiredOps: ['home', 'move_joint', 'wait'], endsAtHome: true, maxDurationS: 30 },
    rubric: rubric(['Blocks and sequence', 'Uses Move joint, Wait and Home blocks in the requested order.', 4], ['Joint targets', 'shoulder_pan 30 degrees and wrist_flex −20 degrees, each over 2 seconds.', 2], ['Simulation evaluation', 'The submitted run has a PASS evaluation.', 3], ['Tidy workspace', 'No loose blocks outside the Start chain.', 1]),
    submission: SUBMISSION,
  },
  {
    key: 'blockly-gripper-cycle',
    language: 'blockly',
    moduleIndex: 1,
    title: 'Blockly 2 — Gripper Cycle',
    description: 'Lower the arm, open and close the gripper with a pause, and finish at Home with the gripper closed.',
    instructions: [
      'Build the program under the Start block so the robot does the following, in this order:',
      '1. Move to the Home position (done).',
      '2. Move shoulder_lift to 25 degrees over 2 seconds (done).',
      '3. Open the gripper.',
      '4. Wait 1 second.',
      '5. Close the gripper.',
      '6. Return to the Home position.',
      '',
      'Run & Evaluate until the result is PASS, then submit that run.',
    ].join('\n'),
    objectives: ['Use the gripper blocks', 'Combine movement, gripper and wait in a sequence', 'Choose how the gripper ends'],
    hints: ['The checks include how the gripper ends: open or closed?', 'Each gripper block takes one second by itself; the Wait block adds the pause.', 'Which block returns every joint to zero?'],
    starterWorkspace: blocklyWorkspace(block('so101_home'), block('so101_move_joint', { JOINT: 'shoulder_lift', ANGLE: 25, SECONDS: 2 })),
    simulationCriteria: { version: 1, requiredOps: ['home', 'move_joint', 'gripper', 'wait'], gripperFinal: 'closed', endsAtHome: true, maxDurationS: 40 },
    rubric: rubric(['Blocks and sequence', 'Move joint, Open gripper, Wait, Close gripper and Home in the requested order.', 4], ['Gripper handling', 'The gripper is opened, held open for a pause and closed again.', 2], ['Simulation evaluation', 'The submitted run has a PASS evaluation.', 3], ['Tidy workspace', 'No loose blocks outside the Start chain.', 1]),
    submission: SUBMISSION,
  },
  {
    key: 'python-joint-control',
    language: 'python',
    moduleIndex: 2,
    title: 'Python 1 — Two-Joint Pose',
    description: 'Write Python that moves two joints to given angles with correct timing and holds the pose.',
    instructions: [
      'Write a Python program that makes the SO-101 do the following, in this order:',
      '1. Move to the Home position (done).',
      '2. Move shoulder_pan to 30 degrees over 2 seconds.',
      '3. Move elbow_flex to −40 degrees over 3 seconds.',
      '4. Wait 1 second.',
      '',
      'Do not return Home: the robot must stay in this pose. Run & Evaluate until the result is PASS, then submit that run.',
    ].join('\n'),
    objectives: ['Call robot.move_joint() with a joint, an angle and a duration', 'Check an angle and a duration against the limits', 'Read the final-pose checks of an evaluation'],
    hints: ['Open the Robot API reference tab and compare the argument order of robot.move_joint().', 'The evaluation compares the final angle of each joint with its target. Which joints must end away from zero?', 'A move that is rejected with TOO_FAST needs a longer duration, not a smaller angle.'],
    starterCode: ['# Python 1 — Two-Joint Pose', '# The SO-101 starts at Home. Complete the program following the instructions.', 'robot.home()', '', '# Example of one move (a different joint from the ones you need):', '# robot.move_joint("wrist_flex", 10, 1)', ''].join('\n'),
    simulationCriteria: { version: 1, requiredOps: ['home', 'move_joint', 'wait'], finalPose: { shoulder_pan: { target: 30, tolerance: 3 }, elbow_flex: { target: -40, tolerance: 3 } }, maxDurationS: 20 },
    rubric: rubric(['API usage', 'Uses robot.home(), robot.move_joint() and robot.wait() with correct arguments.', 3], ['Joint sequence', 'Both targets and durations match the instructions, in order.', 2], ['Simulation evaluation', 'The submitted run has a PASS evaluation.', 3], ['Code clarity', 'Readable program with short comments.', 2]),
    submission: SUBMISSION,
  },
  {
    key: 'python-pick-and-place',
    language: 'python',
    moduleIndex: 3,
    title: 'Python 2 — Pick and Place Sequence',
    description: 'Program a scripted pick-and-place movement with a function, then finish at Home with the gripper closed.',
    instructions: [
      'Write a Python program that performs a pick-and-place movement in joint space. This API has no camera and no object model: the evaluation checks your movements, not an object.',
      'In this order:',
      '1. Home, then open the gripper.',
      '2. Pick side: shoulder_pan 30, shoulder_lift 40, elbow_flex −30 (each move 2 seconds).',
      '3. Close the gripper and wait 1 second (the grasp).',
      '4. Lift shoulder_lift to 10 over 2 seconds.',
      '5. Place side: shoulder_pan −30 over 3 seconds, then shoulder_lift 40 over 2 seconds.',
      '6. Open the gripper (the release) and wait 1 second.',
      '7. Close the gripper and return Home.',
      '',
      'Use a function for the reach so the pick side and the place side share code. Run & Evaluate until the result is PASS, then submit that run. A passing simulation does not authorise the real robot.',
    ].join('\n'),
    objectives: ['Plan a multi-step movement from a written sequence', 'Reuse code with a function and parameters', 'Finish in a known state: gripper closed and robot at Home'],
    hints: ['Write the plan as comments first, then replace each comment with a command.', 'A function with the joint angles as parameters can make both the pick reach and the place reach.', 'The evaluation checks how the program ends: gripper state and whether the robot is at Home.'],
    starterCode: ['# Python 2 — Pick and Place Sequence', '# Plan, then code. The helper below moves two joints in one call.', 'def reach(pan, lift, seconds):', '    robot.move_joint("shoulder_pan", pan, seconds)', '    robot.move_joint("shoulder_lift", lift, seconds)', '', 'robot.home()', '# 1 open the gripper', '# 2 reach the pick side', '# 3 grasp', '# 4 lift, turn to the place side, lower', '# 5 release', '# 6 close the gripper and return Home', ''].join('\n'),
    simulationCriteria: { version: 1, requiredOps: ['home', 'move_joint', 'gripper', 'wait'], gripperFinal: 'closed', endsAtHome: true, maxDurationS: 60 },
    rubric: rubric(['Sequence', 'Home, open, reach, grasp, lift, turn, release, close and Home in the requested order.', 3], ['API usage', 'Uses supported robot commands with valid angles and durations.', 2], ['Code structure', 'Uses a function with parameters instead of repeated lines.', 1], ['Simulation evaluation', 'The submitted run has a PASS evaluation.', 3], ['Code clarity', 'Readable program with short comments.', 1]),
    submission: SUBMISSION,
  },
];
