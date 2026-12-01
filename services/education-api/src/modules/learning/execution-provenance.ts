/**
 * Execution provenance, decided ONLY on the server from facts the server persisted: the execution mode it created and the adapter mode the runtime
 * itself reported when the run started. The browser sends neither, so it cannot influence them.
 *
 *   SIMULATION         the execution was a simulation or a schematic evaluation (no robot)
 *   MOCK_RUNTIME       a real_robot execution whose runtime states it is a fake/mock follower (nothing physical moved)
 *   PHYSICAL_ROBOT     a real_robot execution whose runtime reported an adapter mode the deployment has declared physical
 *   UNVERIFIED_RUNTIME a real_robot execution whose runtime did not say what drove the robot (or said something undeclared)
 *
 * Only PHYSICAL_ROBOT may satisfy a physical practical lesson. Deployments declare which runtime adapter modes are physical with
 * VISTA_PHYSICAL_RUNTIME_MODES (comma separated; empty by default, so nothing counts as physical until configured). A transitional flag,
 * VISTA_ACCEPT_UNSTATED_RUNTIME_AS_PHYSICAL=1, accepts a runtime that states no mode; it is off by default and exists only so an existing
 * deployment can migrate once its runtime reports its mode.
 */
export type ExecutionProvenance = 'SIMULATION' | 'MOCK_RUNTIME' | 'PHYSICAL_ROBOT' | 'UNVERIFIED_RUNTIME';

const SIMULATED_MODES = new Set(['simulation', 'offline_replay', 'schematic']);
const isMockMode = (mode: string) => /^(fake|mock)/i.test(mode) || /(fake|mock)/i.test(mode);

const modeSet = (value: string | undefined) => new Set((value ?? '').split(',').map((m) => m.trim()).filter(Boolean));
/** Adapter modes the operator declared to be a real simulation (VISTA_SIMULATION_RUNTIME_MODES, empty by default). Declaring a mode is necessary, never sufficient. */
export const declaredSimulationModes = (env: NodeJS.ProcessEnv = process.env) => modeSet(env.VISTA_SIMULATION_RUNTIME_MODES);

/**
 * `simulationVerified` is the server's own verdict on the runtime's execution proof (see simulation-attestation.ts), persisted with the run. A declared simulation
 * mode is classified SIMULATION only when it is true; a declared mode without a verified proof is UNVERIFIED_RUNTIME, and a mock can never become a simulation.
 */
/**
 * `physicalVerified` is the server's verdict on the Edge-signed PHYSICAL attestation (see physical-attestation.ts), persisted with the run. A runtime that merely
 * declares a physical adapter mode is never enough: without a verified attestation the run is UNVERIFIED_RUNTIME. A fake/mock adapter can never be PHYSICAL_ROBOT.
 */
export function classifyExecution(input: { executionMode: string; runtimeMode?: string | null; simulationVerified?: boolean | null; physicalVerified?: boolean | null }, env: NodeJS.ProcessEnv = process.env): ExecutionProvenance {
  if (SIMULATED_MODES.has(input.executionMode)) return 'SIMULATION';
  if (input.executionMode !== 'real_robot') return 'UNVERIFIED_RUNTIME';
  const mode = (input.runtimeMode ?? '').trim();
  if (mode && isMockMode(mode)) return 'MOCK_RUNTIME';           // a mock can never be promoted, even if someone lists it as physical
  const declared = modeSet(env.VISTA_PHYSICAL_RUNTIME_MODES);
  if (mode && declaredSimulationModes(env).has(mode)) {
    if (declared.has(mode)) return 'UNVERIFIED_RUNTIME';         // declared both simulation and physical: contradictory configuration, fail closed
    return input.simulationVerified === true ? 'SIMULATION' : 'UNVERIFIED_RUNTIME';
  }
  if (mode && declared.has(mode)) return input.physicalVerified === true ? 'PHYSICAL_ROBOT' : 'UNVERIFIED_RUNTIME';   // declaration alone proves nothing
  if (!mode && env.VISTA_ACCEPT_UNSTATED_RUNTIME_AS_PHYSICAL === '1') return input.physicalVerified === true ? 'PHYSICAL_ROBOT' : 'UNVERIFIED_RUNTIME';
  return 'UNVERIFIED_RUNTIME';
}

/** Is this adapter mode one the deployment declared to be physical hardware (and not a mock/simulation)? A declaration only: it never yields a provenance label. Used to decide whether
 * live telemetry may be RELAYED during a commissioning window; the label PHYSICAL_ROBOT additionally needs a verified attestation (classifyExecution). */
export const isDeclaredPhysicalMode = (mode: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => {
  const value = (mode ?? '').trim();
  return value !== '' && !isMockMode(value) && modeSet(env.VISTA_PHYSICAL_RUNTIME_MODES).has(value) && !declaredSimulationModes(env).has(value);
};

export const satisfiesPhysicalPractical = (provenance: ExecutionProvenance) => provenance === 'PHYSICAL_ROBOT';

export const PROVENANCE_LABEL: Record<ExecutionProvenance, string> = {
  SIMULATION: 'Simulation',
  MOCK_RUNTIME: 'Mock runtime (no physical robot moved)',
  PHYSICAL_ROBOT: 'Physical robot',
  UNVERIFIED_RUNTIME: 'Robot runtime, physical execution not verified',
};
