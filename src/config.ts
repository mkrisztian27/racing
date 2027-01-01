/** The game's name, as shown on the title screen and in share text. */
export const GAME_TITLE = 'Nebula Dash';

/** Public address of the game. A share link is this plus `?r=CODE`. */
export const SITE_URL = 'https://mkrisztian27.github.io/racing/';

/** Version of the multiplayer message format. Peers with different versions do not race together. */
export const PROTOCOL_VERSION = 1;

/**
 * Network settings. Placeholder: the signaling endpoint and the ICE (STUN/TURN) servers are filled in by the
 * networking work, so that a different broker or a relay can be dropped in here without touching game code.
 */
export const NET = {};
