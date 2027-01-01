/**
 * Something thrown while a network message was handled, most likely by the game's own handlers (a
 * screen, the race). It must not take the connection down, and it must not disappear either.
 */
export type ProblemSink = (text: string) => void;

/** Returns the reporter for one session. The same problem is told once: messages come 20 times a second. */
export function problemReporter(sink: ProblemSink | undefined): (during: string, error: unknown) => void {
  const told = new Set<string>();
  return (during, error) => {
    const text = `${during}: ${error instanceof Error ? (error.stack ?? String(error)) : String(error)}`;
    if (told.has(text) || told.size >= 20) return;
    told.add(text);
    try {
      if (sink) sink(text);
      else console.error(text);
    } catch {
      // Reporting a problem must never become one.
    }
  };
}
