# game

The app itself: state machine, race controllers (solo, host, guest), main loop, persistence.

The only folder that wires the others together, so it may import from all of them. Nothing but the entry point, `main.ts`, imports from `game`.
