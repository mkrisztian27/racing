/** What a chat app reads when somebody pastes a room link. */
import { describe, expect, it } from 'vitest';
import html from '../index.html?raw';

const content = (property: string): string | undefined =>
  new RegExp(`<meta property="${property}" content="([^"]*)"`).exec(html)?.[1];

describe('the preview of a shared link', () => {
  it('has a title, a description and a picture at an absolute address', () => {
    expect(content('og:title')).toContain('Nebula Dash');
    expect(content('og:description')).toBeTruthy();
    expect(content('og:image')).toMatch(/^https:\/\/.+\.png$/);
  });

  it('names no address of its own: an app that follows it would lose the room code', () => {
    expect(html).not.toMatch(/<meta[^>]+og:url/);
    expect(html).not.toMatch(/rel="canonical"/);
  });
});
