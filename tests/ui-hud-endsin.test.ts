import { describe, expect, it } from 'vitest';
import { endsInSeconds, endsInText, ENDS_SOON_SECONDS } from '@/ui/hud/format';

describe('HUD: "Race ends in"', () => {
  it('shows whole seconds that have not run out yet', () => {
    expect(endsInText(40)).toBe('Race ends in 0:40');
    expect(endsInText(26.2)).toBe('Race ends in 0:27');
    expect(endsInText(9.01)).toBe('Race ends in 0:10');
    expect(endsInText(0.4)).toBe('Race ends in 0:01');
    expect(endsInText(0)).toBe('Race ends in 0:00');
    expect(endsInText(75)).toBe('Race ends in 1:15');
  });

  it('is off for no clock, and emphasised for the last ten seconds', () => {
    expect(endsInSeconds(null)).toBe(-1);
    expect(endsInSeconds(undefined)).toBe(-1);
    expect(endsInSeconds(Number.NaN)).toBe(-1);
    expect(endsInSeconds(26.2)).toBe(27);
    expect(ENDS_SOON_SECONDS).toBe(10);
  });
});
