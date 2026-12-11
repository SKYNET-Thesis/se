/**
 * "Introduction to Robotics & AI — Theory": a reading-and-quiz course kept apart from the SO-101 practical course.
 * No programming lab, no robot control and no assignment: every module is lessons plus one auto-graded quiz.
 * Statements about VISTA are limited to what the repository implements; the AI module describes concepts and says plainly that
 * VISTA does not ship a trained vision-language-action model.
 */
import type { RoboticsBlock, RoboticsModule, RoboticsQuestion } from './robotics-fundamentals.data';

const h = (text: string): RoboticsBlock => ({ type: 'heading', text });
const p = (text: string): RoboticsBlock => ({ type: 'paragraph', text });
const list = (...items: string[]): RoboticsBlock => ({ type: 'bullet_list', items });
const lesson = (title: string, objective: string, ...blocks: RoboticsBlock[]) => ({ title, objective, blocks });
const single = (code: string, lessonIndex: number, stem: string, options: string[], answer: number, explanation: string): RoboticsQuestion => ({ code, lesson: lessonIndex, type: 'single_choice', stem, options, answer, explanation });
const trueFalse = (code: string, lessonIndex: number, stem: string, answer: boolean, explanation: string): RoboticsQuestion => ({ code, lesson: lessonIndex, type: 'true_false', stem, options: ['True', 'False'], answer: answer ? 0 : 1, explanation });

export const THEORY_COURSE = {
  title: 'Introduction to Robotics & AI — Theory',
  description: 'What a robot is, how it senses and moves, and where artificial intelligence fits in. Reading and quizzes only; the hands-on SO-101 programming lives in its own practical course.',
  level: 'BEGINNER' as const,
  tags: ['Theory', 'Robotics', 'AI'],
};

export const THEORY_MODULES: RoboticsModule[] = [
  {
    title: 'What is a robot?',
    summary: 'The parts every robot arm has and the words used to describe them.',
    lessons: [
      lesson('Robots, arms and degrees of freedom', 'Name the main parts of a robot arm and explain degrees of freedom',
        h('From machine to robot'),
        p('A robot is a machine that senses something, decides what to do and acts on the world. A thermostat senses and acts but is not usually called a robot; an arm that moves a part from one place to another is.'),
        h('The arm'),
        list('Links are the rigid segments.', 'Joints connect links and allow rotation (or sliding).', 'The end effector is the tool at the tip. On a gripper arm it is the gripper.'),
        p('Each independent way a joint can move is one degree of freedom (DOF). An arm with five rotating joints plus a gripper, like the SO-101, has five arm DOF and one gripper DOF. More DOF reach more poses but are harder to control.')),
      lesson('Sensors, actuators and the control loop', 'Describe how sensing, deciding and acting form a loop',
        h('Sensors and actuators'),
        p('Sensors measure: joint angle encoders, cameras, force sensors. Actuators move: electric motors drive each joint. The controller compares what the sensors report with the target and changes the motor command.'),
        h('The loop'),
        list('Sense: read the current joint angles.', 'Decide: compare with the target angle.', 'Act: command the motor to reduce the difference.', 'Repeat many times per second.'),
        p('A small, repeated correction is called feedback control. Tracking error is the gap between the commanded and the measured position.')),
    ],
    quiz: {
      title: 'What is a robot? quiz', passPercent: 70,
      questions: [
        single('TH1-Q1', 0, 'Which part connects two links and lets them rotate?', ['Joint', 'End effector', 'Sensor', 'Controller'], 0, 'A joint connects links and provides the movement.'),
        single('TH1-Q2', 0, 'What is the end effector of a gripper arm?', ['The gripper at the tip', 'The base', 'The power supply', 'The first joint'], 0, 'The end effector is the tool that touches the world.'),
        single('TH1-Q3', 1, 'Which component turns a command into movement?', ['Actuator (motor)', 'Encoder', 'Camera', 'Comment in the program'], 0, 'Actuators move; sensors measure.'),
        trueFalse('TH1-Q4', 1, 'In feedback control, the controller uses measured values to correct the next command.', true, 'Feedback means the measurement influences the next action.'),
      ],
    },
  },
  {
    title: 'Simulation and safety',
    summary: 'Why robots are tested in simulation first, and the safety habits that go with real hardware.',
    lessons: [
      lesson('Why simulate first', 'Explain the purpose and the limits of a physics simulation',
        h('A safe place to be wrong'),
        p('A physics simulator such as MuJoCo computes how a modelled robot moves under the commands of a program. A mistake costs nothing: the virtual arm may hit its own base, the real one is not touched.'),
        h('Limits'),
        list('A model is simpler than the real arm: friction, cable drag and wear are only approximated.', 'A program that passes in simulation may still need care on hardware.', 'Passing a simulation is evidence for a person to review, not permission to run.')),
      lesson('Safety on real hardware', 'List the safety rules for working near a real robot arm',
        h('Habits'),
        list('Keep people and objects out of the arm\'s reach while it can move.', 'Know where the stop control is before anything starts.', 'A responsible person confirms the start; a program never starts itself.', 'Stop first, ask questions afterwards.'),
        p('In VISTA, a student only simulates. An instructor decides whether a submitted program may be shown on the real arm, and an operator at the robot station confirms the start.')),
    ],
    quiz: {
      title: 'Simulation and safety quiz', passPercent: 70,
      questions: [
        single('TH2-Q1', 0, 'What is the main benefit of simulating a program first?', ['Mistakes do not damage a real robot', 'The robot becomes faster', 'No testing is needed later', 'The program becomes shorter'], 0, 'Simulation is a safe place to find mistakes.'),
        trueFalse('TH2-Q2', 0, 'A program that passes a simulation is guaranteed to be safe on the real robot.', false, 'The model is an approximation; a person still reviews and confirms.'),
        single('TH2-Q3', 1, 'Who confirms the start of a program on a real arm in VISTA?', ['An operator at the robot station', 'The student from home', 'The simulator automatically', 'Nobody'], 0, 'Instructor approval and operator confirmation are separate human steps.'),
        trueFalse('TH2-Q4', 1, 'You should know where the stop control is before starting.', true, 'Always locate the stop control first.'),
      ],
    },
  },
  {
    title: 'Artificial intelligence in robotics',
    summary: 'How learned models relate to robot control, and what that means for a classroom project.',
    lessons: [
      lesson('Programmed behaviour and learned behaviour', 'Contrast an explicit program with a learned policy',
        h('Two ways to decide'),
        p('A programmed robot follows instructions written by a person: move this joint to that angle. The behaviour is predictable and easy to check.'),
        p('A learned policy maps observations (camera images, joint angles) to actions using parameters found by training on examples. It can handle situations nobody wrote a rule for, but its decisions are harder to predict and must be checked before use.'),
        list('Programmed: transparent, limited to what the author anticipated.', 'Learned: flexible, needs data, can fail in unexpected ways.')),
      lesson('Vision-language-action models', 'Explain what a vision-language-action (VLA) model is and what it needs',
        h('The idea'),
        p('A vision-language-action model takes a camera image and a text instruction such as "pick up the cube" and proposes robot actions. It combines three abilities: seeing, understanding language and acting.'),
        h('What it needs'),
        list('A trained model and its weights.', 'Camera input that matches how it was trained.', 'A mapping from its output to the joints of the specific robot.', 'A safety layer that checks every proposed action before anything moves.'),
        p('A VLA proposes; it does not decide alone. In a school setting its proposals must pass validation and a human confirmation, exactly like a student\'s program.')),
    ],
    quiz: {
      title: 'Artificial intelligence in robotics quiz', passPercent: 70,
      questions: [
        single('TH3-Q1', 0, 'Which behaviour is easiest to predict and check?', ['A programmed sequence', 'A learned policy with unknown data', 'Random movement', 'Neither'], 0, 'Explicit programs are transparent.'),
        single('TH3-Q2', 0, 'What does a learned policy use to choose actions?', ['Parameters found by training', 'Only fixed if-statements', 'The user\'s email', 'The robot colour'], 0, 'Training adjusts the parameters.'),
        single('TH3-Q3', 1, 'What are the inputs of a vision-language-action model?', ['An image and a text instruction', 'Only a password', 'Only a battery level', 'A spreadsheet of grades'], 0, 'It combines vision and language to propose actions.'),
        trueFalse('TH3-Q4', 1, 'Actions proposed by a VLA model may be sent straight to the motors without any check.', false, 'Every proposal must be validated and confirmed by a person.'),
      ],
    },
  },
];
