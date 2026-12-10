"""The student-facing Robot API reference (web) must describe exactly what the plan validator enforces: this fails when either side changes."""
import ast
import json
import unittest
from pathlib import Path

from vista_edge import plan

REFERENCE = Path(__file__).resolve().parents[3] / 'web' / 'robot-edu' / 'src' / 'data' / 'robotApiReference.json'


def sandbox_robot_class():
    """`_child.py` only runs inside the sandbox (it executes on import), so take its `Robot` class from the source."""
    source = (Path(plan.__file__).parent / '_child.py').read_text(encoding='utf-8')
    node = next(n for n in ast.parse(source).body if isinstance(n, ast.ClassDef) and n.name == 'Robot')
    scope = {'P': plan}
    exec(compile(ast.Module(body=[node], type_ignores=[]), '_child.py', 'exec'), scope)
    return scope['Robot']


Robot = sandbox_robot_class()


def run(source):
    """Runs a reference example the way the sandbox child does, then validates it like the host."""
    robot = Robot()
    exec(source, {'robot': robot})  # trusted repository content only
    return plan.validate_plan({'schema': plan.SCHEMA, 'schemaVersion': plan.SCHEMA_VERSION, 'steps': robot._steps})


class RobotApiReferenceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ref = json.loads(REFERENCE.read_text(encoding='utf-8'))

    def test_limits_match_the_validator(self):
        limits = self.ref['limits']
        self.assertEqual({k: tuple(map(float, v)) for k, v in limits['joints'].items()}, plan.JOINT_LIMITS_DEG)
        self.assertEqual(
            (limits['minMoveSeconds'], limits['maxMoveSeconds'], limits['maxSpeedDegPerSecond'], limits['maxWaitSeconds'], limits['maxTotalSeconds'], limits['maxCommands'], limits['homeSeconds']),
            (plan.MIN_MOVE_S, plan.MAX_MOVE_S, plan.MAX_SPEED_DEG_S, plan.MAX_WAIT_S, plan.MAX_TOTAL_S, plan.MAX_STEPS, plan.HOME_S))

    def test_documented_commands_are_exactly_the_public_robot_methods(self):
        public = {name for name in dir(Robot) if not name.startswith('_')}
        self.assertEqual({c['name'] for c in self.ref['commands']}, public)

    def test_every_command_example_is_accepted(self):
        for command in self.ref['commands']:
            with self.subTest(command['name']):
                self.assertTrue(run(command['example'])['steps'])

    def test_every_error_example_raises_the_documented_code(self):
        errors = [e for c in self.ref['commands'] for e in c['errors']]
        self.assertTrue(errors)
        for error in errors:
            with self.subTest(error['example']):
                with self.assertRaises(plan.PlanError) as caught:
                    run(error['example'])
                self.assertEqual(caught.exception.code, error['code'])

    def test_every_program_error_example_is_refused(self):
        for error in self.ref['programErrors']:
            with self.subTest(error['code']):
                with self.assertRaises((plan.PlanError, AttributeError)):
                    run(error['example'])


if __name__ == '__main__':
    unittest.main()
