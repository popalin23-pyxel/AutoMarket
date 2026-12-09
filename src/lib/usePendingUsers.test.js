import { describe, it, expect } from 'vitest';
import { pendingTitle } from './usePendingUsers.js';

describe('notifica nuovi account', () => {
  it('titolo al singolare e al plurale', () => {
    expect(pendingTitle(1)).toBe('Nuovo account da approvare');
    expect(pendingTitle(3)).toBe('3 nuovi account da approvare');
  });
});
