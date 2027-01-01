/** Which errors are the game's own (the card) and which are somebody else's (the log only). */
import { describe, expect, it } from 'vitest';
import { isOwnError, isOwnRejection, isOwnScript } from '@/game/browser/errors';

const ORIGIN = 'https://play.example';

function errorWithStack(stack: string): Error {
  const error = new Error('x');
  error.stack = stack;
  return error;
}

describe('whose error is it', () => {
  it('knows the script files of this site', () => {
    expect(isOwnScript(`${ORIGIN}/racing/assets/index-a1b2.js`, ORIGIN)).toBe(true);
    expect(isOwnScript(`${ORIGIN}/src/main.ts?t=17`, ORIGIN)).toBe(true);
    expect(isOwnScript(`${ORIGIN}/racing/?r=ABCDE`, ORIGIN)).toBe(false);
    expect(isOwnScript(`${ORIGIN}.evil.example/assets/index.js`, ORIGIN)).toBe(false);
    expect(isOwnScript('https://cdn.example/inject.js', ORIGIN)).toBe(false);
    expect(isOwnScript('', ORIGIN)).toBe(false);
  });

  it('shows the card for an error thrown in the game\'s own file', () => {
    expect(
      isOwnError({ message: 'Uncaught TypeError: x is undefined', filename: `${ORIGIN}/assets/index-a1.js` }, ORIGIN),
    ).toBe(true);
  });

  it('does not for what browsers report about scripts from elsewhere', () => {
    expect(isOwnError({ message: 'Script error.', filename: '' }, ORIGIN)).toBe(false);
    expect(isOwnError({ message: 'Script error.', filename: `${ORIGIN}/assets/index-a1.js` }, ORIGIN)).toBe(false);
    expect(isOwnError({ message: 'Uncaught Error: autofill', filename: '' }, ORIGIN)).toBe(false);
    expect(isOwnError({ message: 'Uncaught Error: tracker', filename: 'https://cdn.example/t.js' }, ORIGIN)).toBe(false);
    // Code injected into the page itself is reported against the page's address, not a script file.
    expect(isOwnError({ message: 'Uncaught Error: injected', filename: `${ORIGIN}/racing/?r=ABCDE` }, ORIGIN)).toBe(false);
    expect(isOwnError({ message: 'Uncaught Error: injected', filename: 'user-script:1' }, ORIGIN)).toBe(false);
  });

  it('counts an error that interrupted the game, whoever threw it', () => {
    const inGame = `Error: x\n    at get clientWidth (user-script:1:1)\n    at frame (${ORIGIN}/assets/index-a1.js:10:20)`;
    const elsewhere = 'Error: x\n    at inject (user-script:1:1)\n    at <anonymous>:1:16';
    expect(isOwnError({ message: 'Uncaught Error: x', filename: '', stack: inGame }, ORIGIN)).toBe(true);
    expect(isOwnError({ message: 'Uncaught Error: x', filename: 'user-script', stack: inGame }, ORIGIN)).toBe(true);
    expect(isOwnError({ message: 'Uncaught Error: x', filename: '', stack: elsewhere }, ORIGIN)).toBe(false);
    expect(isOwnError({ message: 'Uncaught Error: x', filename: 'https://cdn.example/t.js', stack: elsewhere }, ORIGIN)).toBe(false);
  });

  it('judges an unhandled rejection by where its Error was made', () => {
    expect(isOwnRejection(errorWithStack(`Error: x\n    at load (${ORIGIN}/assets/index-a1.js:3:9)`), ORIGIN)).toBe(true);
    // Safari and Firefox write frames as name@address.
    expect(isOwnRejection(errorWithStack(`load@${ORIGIN}/assets/index-a1.js:3:9\nrun@${ORIGIN}/assets/index-a1.js:1:1`), ORIGIN)).toBe(true);
    expect(isOwnRejection(errorWithStack('Error: x\n    at https://cdn.example/t.js:1:1'), ORIGIN)).toBe(false);
    expect(isOwnRejection(errorWithStack('Error: x\n    at <anonymous>:1:16'), ORIGIN)).toBe(false);
    expect(isOwnRejection(errorWithStack('NotAllowedError: play() failed'), ORIGIN)).toBe(false);
    expect(isOwnRejection('a string', ORIGIN)).toBe(false);
    expect(isOwnRejection(undefined, ORIGIN)).toBe(false);
  });
});
