/** The game's name, as shown on the title screen and in share text. */
export const GAME_TITLE = 'Nebula Dash';

/** Public address of the game. A share link is this plus `?r=CODE`. */
export const SITE_URL = 'https://mkrisztian27.github.io/racing/';

/** Version of the multiplayer message format. Peers with different versions do not race together. */
export const PROTOCOL_VERSION = 1;

/** Where the signalling service (a PeerJS server) lives. */
export interface BrokerConfig {
  host: string;
  port: number;
  /** Path the PeerJS server is mounted on, for example '/' or '/myapp'. */
  path: string;
  /** true = wss/https. */
  secure: boolean;
  /** The PeerJS server's API key ('peerjs' unless the server was set up with another one). */
  key: string;
}

/**
 * Network settings: the service that introduces browsers to each other, and the servers that help them find
 * a direct path. Change them here to use a self-hosted broker or to add a relay; no game code needs to know.
 */
export const NET: {
  /**
   * A room's id on the broker is this plus the room code. The number is the transport's wire version: it
   * changes when old and new builds could no longer talk to each other, so that they never meet.
   */
  roomIdPrefix: string;
  /** null = the public PeerJS cloud (0.peerjs.com, port 443, secure). */
  broker: BrokerConfig | null;
  /**
   * STUN and TURN servers. Two public STUN servers of different companies tell a device its own public
   * address, which is enough for most pairs of networks. There is NO relay (TURN): the ones PeerJS names by
   * default no longer exist (their host names have no address), so they are left out. Two players whose
   * networks allow no direct path (often: both on mobile data, or a guest Wi-Fi that keeps its devices
   * apart) cannot play together until a relay is added to this list, for example
   *   { urls: 'turn:relay.example.org:3478', username: 'nebula', credential: '...' }
   * null = the PeerJS defaults.
   * A TURN password in this file is public: use short-lived credentials for a paid relay.
   */
  iceServers: RTCIceServer[] | null;
} = {
  roomIdPrefix: 'nebula-dash-1-',
  broker: null,
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }],
};
