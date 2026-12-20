import { classifyExecution, declaredSimulationModes } from './execution-provenance';

const env = (extra: Record<string, string> = {}) => ({ ...extra }) as NodeJS.ProcessEnv;
const SIM = env({ VISTA_SIMULATION_RUNTIME_MODES: 'mujoco_simulation' });

describe('a real simulation is classified from a verified proof, never from a label', () => {
  it('nothing is a simulation unless the operator declared the mode', () => {
    expect(declaredSimulationModes(env()).size).toBe(0);
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'mujoco_simulation', simulationVerified: true }, env())).toBe('UNVERIFIED_RUNTIME');
  });

  it('a declared mode with a verified proof is SIMULATION', () => {
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'mujoco_simulation', simulationVerified: true }, SIM)).toBe('SIMULATION');
  });

  it('a declared mode without a verified proof is UNVERIFIED_RUNTIME (declaration alone is never enough)', () => {
    for (const verified of [false, null, undefined]) {
      expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'mujoco_simulation', simulationVerified: verified }, SIM)).toBe('UNVERIFIED_RUNTIME');
    }
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'mujoco_simulation' }, SIM)).toBe('UNVERIFIED_RUNTIME');
  });

  it('a mock is never promoted, whatever is declared or verified', () => {
    const declaredMock = env({ VISTA_SIMULATION_RUNTIME_MODES: 'fake_follower,mujoco_simulation', VISTA_PHYSICAL_RUNTIME_MODES: 'fake_follower' });
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'fake_follower', simulationVerified: true }, declaredMock)).toBe('MOCK_RUNTIME');
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'mock_mujoco', simulationVerified: true }, env({ VISTA_SIMULATION_RUNTIME_MODES: 'mock_mujoco' }))).toBe('MOCK_RUNTIME');
  });

  it('a mode declared both simulation and physical is a contradictory configuration and fails closed', () => {
    const both = env({ VISTA_SIMULATION_RUNTIME_MODES: 'x_mode', VISTA_PHYSICAL_RUNTIME_MODES: 'x_mode' });
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'x_mode', simulationVerified: true }, both)).toBe('UNVERIFIED_RUNTIME');
  });

  it('a verified simulation can never be physical, and declaring simulation does not change what counts as physical', () => {
    const mixed = env({ VISTA_SIMULATION_RUNTIME_MODES: 'mujoco_simulation', VISTA_PHYSICAL_RUNTIME_MODES: 'so101_follower' });
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'mujoco_simulation', simulationVerified: true }, mixed)).not.toBe('PHYSICAL_ROBOT');
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'so101_follower', simulationVerified: true }, mixed)).toBe('UNVERIFIED_RUNTIME');   // a simulation verdict is not a physical one
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'so101_follower', physicalVerified: true }, mixed)).toBe('PHYSICAL_ROBOT');
  });

  it('a missing or unknown runtime identity stays UNVERIFIED even when the flag says verified', () => {
    for (const runtimeMode of [null, undefined, '', '   ', 'some_unknown_adapter']) {
      expect(classifyExecution({ executionMode: 'real_robot', runtimeMode, simulationVerified: true }, SIM)).toBe('UNVERIFIED_RUNTIME');
    }
  });

  it('the pre-existing rules are unchanged', () => {
    expect(classifyExecution({ executionMode: 'simulation' }, env())).toBe('SIMULATION');
    expect(classifyExecution({ executionMode: 'schematic' }, env())).toBe('SIMULATION');
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'fake_follower' }, env())).toBe('MOCK_RUNTIME');
    expect(classifyExecution({ executionMode: 'real_robot', runtimeMode: 'so101_follower', physicalVerified: true }, env({ VISTA_PHYSICAL_RUNTIME_MODES: 'so101_follower' }))).toBe('PHYSICAL_ROBOT');
    expect(classifyExecution({ executionMode: 'other' }, env())).toBe('UNVERIFIED_RUNTIME');
  });
});
