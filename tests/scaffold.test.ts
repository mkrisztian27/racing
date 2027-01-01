import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, SITE_URL } from '@/config';

describe('scaffold', () => {
  it('has a positive integer protocol version', () => {
    expect(Number.isInteger(PROTOCOL_VERSION)).toBe(true);
    expect(PROTOCOL_VERSION).toBeGreaterThan(0);
  });

  it('has a site URL that share links can be appended to', () => {
    expect(SITE_URL).toMatch(/^https:\/\/.+\/$/);
  });
});
