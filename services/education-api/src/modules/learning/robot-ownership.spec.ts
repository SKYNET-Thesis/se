import { ownershipState } from './robot-ownership';

describe('robot ownership state', () => {
  it('has exactly one owner or reports why not', () => {
    expect(ownershipState(null, [])).toBe('unassigned');
    expect(ownershipState(null, ['a'])).toBe('unconfirmed');
    expect(ownershipState(null, ['a', 'a'])).toBe('unconfirmed');
    expect(ownershipState(null, ['a', 'b'])).toBe('conflict');
    expect(ownershipState('a', [])).toBe('assigned');
    expect(ownershipState('a', ['a'])).toBe('assigned');
    expect(ownershipState('a', ['b'])).toBe('conflict');
    expect(ownershipState('a', ['a', 'b'])).toBe('conflict');
  });
});
