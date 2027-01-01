import { describe, it } from 'vitest';
import { expectFairLevels } from './helpers/levels';

// The targets are described in helpers/levels.ts; Neon Heights is in sim-ai-levels.test.ts.
describe('how hard each level is for a person on Glowmoss Canyon (stand-in drivers, rubber band on)', () => {
  it('Easy, Normal and Hard meet their targets', () => {
    expectFairLevels('alien');
  }, 300_000);
});
