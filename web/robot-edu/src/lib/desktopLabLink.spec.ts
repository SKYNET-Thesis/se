import { describe, expect, it } from 'vitest';
import { desktopLabUri, desktopLabReturnPath, requiresDesktopLab } from './desktopLabLink';

const id = '7fef64a0-04be-44fb-9fa2-c42cf949f865';

describe('desktop lab navigation contract', () => {
  it('offers Desktop only for assigned simulation or physical labs', () => {
    expect(requiresDesktopLab({ kind: 'physical_lab' })).toBe(true);
    expect(requiresDesktopLab({ kind: 'simulation' })).toBe(false);
    expect(requiresDesktopLab({ kind: 'simulation', requiresDesktop: true })).toBe(true);
    expect(requiresDesktopLab({ kind: 'knowledge_check' })).toBe(false);
    expect(requiresDesktopLab({ kind: 'knowledge_check' }, 'robot_lab')).toBe(false);
    expect(requiresDesktopLab(null, 'robot_lab')).toBe(true);
    expect(requiresDesktopLab({ kind: 'symbolic_program' })).toBe(false);
    expect(requiresDesktopLab(null)).toBe(false);
  });

  it('puts only the classroom assignment UUID in the protocol URI', () => {
    expect(desktopLabUri(id)).toBe(`vista-lab://assignment/${id}`);
    expect(desktopLabUri('../bad')).toBeNull();
    expect(desktopLabUri(`${id}?token=secret`)).toBeNull();
  });

  it('accepts only an assignment return path', () => {
    expect(desktopLabReturnPath(`/my-learning/${id}`)).toBe(`/my-learning/${id}`);
    expect(desktopLabReturnPath('https://evil.test')).toBeNull();
    expect(desktopLabReturnPath('/my-learning/../../admin')).toBeNull();
  });
});
