"""SO-101 follower behind the executor's driver interface, using LeRobot 0.6.0's own `SO101Follower`.

Reached only through `executor.execute_plan` with a commissioning profile (commissioning.py); there is none by default. Tested on a fake bus only:
no real motor has ever been commanded through this module. Known limits:
  - `disconnect` turns torque off, as LeRobot does: the arm can fall from wherever it is;
  - the motor lock is shared by users of this module; the Desktop additionally holds its own hardware lease so Teleoperation cannot run at the same time.
"""
import fcntl
import hashlib
import os
from pathlib import Path

LEROBOT_VERSION = '0.6.0'


class AdapterRefused(RuntimeError):
    def __init__(self, code, message):
        super().__init__(f'{code}: {message}')
        self.code = code


class SO101Driver:
    is_fake = False   # never change: the executor's refusal of real hardware depends on it

    def __init__(self, port, calibration_file, calibration_sha256, lock_path):
        self.port, self.calibration_file = port, Path(calibration_file)
        self.calibration_sha256, self.lock_path = calibration_sha256, Path(lock_path)
        self._robot = self._lock = None

    def read_pose(self):
        """Preflight: present position of every joint with torque OFF. Never configures, never writes a goal, never enables torque."""
        if self._robot is not None:
            raise AdapterRefused('ALREADY_CONNECTED', 'driver is already connected')
        try:
            robot = self._open()
            return dict(robot.bus.sync_read('Present_Position'))
        finally:
            self.disconnect()   # closes the bus (torque off) and releases the lock

    def connect(self, start_pose_tolerance_deg=None):
        """Fail closed in this order: calibration identity, exclusive ownership, motors match the calibration. Nothing is ever calibrated here."""
        if self._robot is not None:
            raise AdapterRefused('ALREADY_CONNECTED', 'driver is already connected')
        try:
            robot = self._open()
            present = robot.bus.sync_read('Present_Position')
            if start_pose_tolerance_deg is not None and any(not abs(v) <= start_pose_tolerance_deg for v in present.values()):   # five joints in degrees and the gripper in percent: the plan starts from all zeros
                raise AdapterRefused('START_POSE_NOT_HOME', 'move the arm to the home pose by hand (torque is off)')
            # configure() re-enables torque: the stored goal must equal the present position first, or the arm jumps to an old target.
            robot.bus.sync_write('Goal_Position', present)
            robot.configure()
        except BaseException:
            self.disconnect()
            raise

    def _open(self):
        """Calibration identity, exclusive ownership, then the bus. The opened robot is kept so that disconnect() always cleans up."""
        try:
            digest = hashlib.sha256(self.calibration_file.read_bytes()).hexdigest()
        except OSError as error:
            raise AdapterRefused('CALIBRATION_MISSING', 'the pinned calibration file cannot be read') from error
        if digest != self.calibration_sha256:
            raise AdapterRefused('CALIBRATION_CHANGED', 'the calibration file is not the pinned one')
        lock = os.open(self.lock_path, os.O_RDWR | os.O_CREAT, 0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            os.close(lock)
            raise AdapterRefused('MOTOR_BUSY', 'another process owns the motors') from error
        self._lock = lock
        try:
            from lerobot.robots.so_follower import SO101Follower, SO101FollowerConfig
            robot = SO101Follower(SO101FollowerConfig(port=self.port, id=self.calibration_file.stem, calibration_dir=self.calibration_file.parent,
                                                      use_degrees=True, disable_torque_on_disconnect=True))
            self._robot = robot
            robot.bus.connect()
            if not robot.is_calibrated:
                raise AdapterRefused('NOT_CALIBRATED', 'the motors do not match the pinned calibration')
        except BaseException:
            self.disconnect()
            raise
        return robot

    def get_observation(self):
        return self._connected().get_observation()

    def send_action(self, action):
        return self._connected().send_action(action)

    def disconnect(self):
        """Torque off, port closed, lock released. Safe to call twice and after a failed connect."""
        robot, self._robot = self._robot, None
        try:
            if robot is not None and robot.bus.is_connected:
                robot.bus.disconnect(True)
        finally:
            if self._lock is not None:
                os.close(self._lock)
                self._lock = None

    def _connected(self):
        if self._robot is None:
            raise AdapterRefused('NOT_CONNECTED', 'driver is not connected')
        return self._robot

    def __enter__(self):
        self.connect()
        return self

    def __exit__(self, *_):
        self.disconnect()


def port_for_serial(serial, by_id='/dev/serial/by-id'):
    """The stable by-id port of the commissioned USB adapter; never ttyACMn, whose order changes."""
    hits = sorted(n for n in os.listdir(by_id) if n.rsplit('-if', 1)[0].endswith(f'_{serial}')) if os.path.isdir(by_id) else []
    if len(hits) != 1:
        raise AdapterRefused('ROBOT_NOT_CONNECTED', 'the commissioned follower is not (uniquely) connected')
    return os.path.join(by_id, hits[0])


def assert_port_free(port, proc='/proc'):
    """Refuses when another process (Teleoperation, a script) already has the serial device open."""
    target = os.path.realpath(port)
    for pid in os.listdir(proc):
        if not pid.isdigit() or int(pid) == os.getpid():
            continue
        try:
            handles = [os.readlink(os.path.join(proc, pid, 'fd', fd)) for fd in os.listdir(os.path.join(proc, pid, 'fd'))]
        except OSError:
            continue
        if target in handles:
            raise AdapterRefused('MOTOR_BUSY', 'another process has the follower port open')


def from_commissioning(profile, lock_path=None):
    port = port_for_serial(profile['followerSerial'])
    assert_port_free(port)
    return SO101Driver(port, profile['calibrationFile'], profile['calibrationSha256'],
                       lock_path or os.path.expanduser('~/.config/vista-edge/so101-motor.lock'))
