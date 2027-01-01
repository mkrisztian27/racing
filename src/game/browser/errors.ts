/**
 * Whose error is it? A page opened inside a chat app's built-in browser shares its window with
 * scripts that app injects, and their failures arrive at the same `error` and `unhandledrejection`
 * handlers as the game's. Only the game's own are worth stopping the player for.
 */

const SCRIPT_PATH = /\.(?:m?js|tsx?)$/;

/** True for the address of a script file served from the game's own origin. */
export function isOwnScript(url: string, origin: string): boolean {
  if (!origin || !url.startsWith(`${origin}/`)) return false;
  const path = url.slice(origin.length).split(/[?#]/, 1)[0] ?? '';
  return SCRIPT_PATH.test(path);
}

/**
 * True when one of the game's own files is on the stack: the game was running when it happened,
 * whoever threw (a browser function someone has wrapped can throw in the middle of a frame).
 */
function ranInOwnScript(stack: string, origin: string): boolean {
  for (const line of stack.split('\n')) {
    // A stack line that gives a place: "at name (file:line:column)" or "name@file:line:column".
    const match = /([^\s()@]+):\d+:\d+\)?\s*$/.exec(line);
    if (match?.[1] && isOwnScript(match[1], origin)) return true;
  }
  return false;
}

export interface ErrorFacts {
  message: string;
  /** ErrorEvent.filename: where it was thrown. '' when the browser will not say. */
  filename: string;
  /** The thrown Error's stack, when there is one. */
  stack?: string;
}

/** An uncaught error that was thrown by, or in the middle of, one of the game's own script files. */
export function isOwnError(facts: ErrorFacts, origin: string): boolean {
  // What browsers report for a script from elsewhere: no message, no file, no stack.
  if (/^script error\.?$/i.test(facts.message.trim())) return false;
  if (facts.filename && isOwnScript(facts.filename, origin)) return true;
  return facts.stack !== undefined && ranInOwnScript(facts.stack, origin);
}

/** A rejected promise nobody handled, whose Error was made while one of the game's own files was running. */
export function isOwnRejection(reason: unknown, origin: string): boolean {
  if (!(reason instanceof Error) || typeof reason.stack !== 'string') return false;
  return ranInOwnScript(reason.stack, origin);
}
