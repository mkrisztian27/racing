/** Network timing numbers (design §9, §18.5). Times are milliseconds unless a name says otherwise. */

export const NET = {
  /** Kart snapshots sent per second by each owner. */
  snapshotHz: 20,
  /** Unused since remote karts are shown in the present (§18.5); kept so old references compile. */
  interpDelayMs: 100,
  /** A remote kart is carried forward along its arc for at most this long after its last snapshot. */
  maxExtrapolateMs: 1000,
  /** Shown position further than this (metres) from the prediction: jump instead of blending. */
  snapDistance: 5,
  /** How fast the shown state closes on the prediction, per second. */
  blendRate: 10,
  /** Both sides say something on the reliable channel at least this often. */
  heartbeatMs: 1000,
  /** Kept for older references: clock pings ride on the heartbeat. */
  syncEveryMs: 1000,
  /** Clock pings sent back to back after joining, so the estimate is good before the first race. */
  syncBurst: 5,
  /** The host clock is taken from the lowest round trip of this many recent pings. */
  syncSamples: 8,
  /** Guests: "Waiting for host…" after this much silence. */
  hostSilentMs: 2000,
  /** Guests: the host counts as gone after this much silence; reconnecting follows. */
  hostGoneMs: 4000,
  /** Host: a guest counts as gone after this much silence. */
  guestGoneMs: 4000,
  /**
   * How long a guest keeps trying to get back to the same host: long enough for a new
   * registration with the broker and a new connection on a phone network, several times over.
   */
  reconnectMs: 6000,
  /** While reconnecting: a knock that got no answer at all is followed by another after this long... */
  reconnectKnockMs: 2500,
  /** ...and one that was turned away ("no such room", no network) after this long. */
  reconnectRetryMs: 500,
  /** A reconnect that got through and waits for its welcome when the time runs out gets this much more. */
  reconnectGraceMs: 3000,
  /**
   * No housekeeping on a device for this long means the device itself stood still (a locked
   * phone, a page busy loading): silence measured across such a gap says nothing about the others.
   */
  frozenMs: 1500,
  /** A freeze this recent is remembered when the host says its computer driver has our kart. */
  frozeMemoryMs: 20000,
  /**
   * Between "load this race" and GO the host may stay silent for the loading time plus this:
   * building a track keeps a slow phone busy for many seconds, and it can say nothing meanwhile.
   */
  loadSilenceExtraMs: 15000,
  /** A guest that has not finished loading is kept this long past the loading time before it is dropped. */
  loadGuestExtraMs: 15000,
  /** After its own load a host listens this long for "loaded" from the others before starting without them. */
  loadHearMs: 1500,
  /** A guest whose load ends this long after GO takes its kart over from the host instead of the grid. */
  lateStartMs: 500,
  /** A guest waiting to take its kart over takes it anyway after this long without a sign of it. */
  takeoverWaitMs: 2500,
  /**
   * A hello carrying the token of a seat that is still connected, but not naming the seat, takes
   * it over only if that seat has been quiet this long; otherwise it is another tab of the same
   * browser and gets its own seat.
   */
  takeoverQuietMs: 1500,
  /** A join that finds no room (the host is not there yet, or not reachable) is tried again this often... */
  joinRetryMs: 2000,
  /**
   * ...for this long, before it gives up. Long, because of the most common evening: the host shares
   * the link from a phone, whose browser puts the page to sleep while the chat app is open. Time in
   * which the joining device itself stood still does not count.
   */
  joinPatienceMs: 120000,
  /** A join that the network prevents (no direct path, no meeting service) gives up after this long. */
  joinNetworkPatienceMs: 20000,
  /** The card says what stands in the way once a join has waited this long. */
  joinExplainMs: 7000,
  /** The later generations of the room are looked at with the first tries, then with every third. */
  joinProbeTries: 3,
  // ---- host handover (design §9.6) ----
  /**
   * When the host is gone for good, the first connected player in the succession opens the room
   * again at once; each one further down the list first looks for that room this much longer
   * (a knock on an address nobody holds takes the broker about 5 s to answer).
   */
  handoverStepMs: 6000,
  /** While looking for the re-formed room, a knock that found nothing is repeated this soon. */
  handoverRetryMs: 500,
  /** One look for the re-formed room, after the first, takes at most this long. */
  handoverLookMs: 3500,
  /** A host lost without a goodbye: one last look for it, before the room opens under a new one, takes at most this. */
  handoverCheckMs: 4000,
  /** No new host and no way to become one after this long: the room is over. */
  handoverGiveUpMs: 30000,
  /** A new host keeps the seats of the players it expects back for this long. */
  regroupMs: 15000,
  /**
   * A joiner tries the address in the link first. If that has not connected after this long it
   * also tries the next generations of the room (the host may have changed and the first host's
   * registration may linger).
   */
  probeDelayMs: 2500,
  /** How many generations past the one asked for a joiner looks at. */
  probeSpan: 3,
  /** A host that took a room over tries this often to get the share link's own address too. */
  aliasRetryMs: 4000,
  /** A host in doubt (its page was frozen, all guests vanished) looks for a newer host this often, this long. */
  doubtEveryMs: 4000,
  doubtForMs: 24000,
  /** Delay between "everyone loaded" and GO (covers flyover + countdown). */
  goDelayMs: 6500,
  loadTimeoutMs: 10000,
  /**
   * A joining guest waits this long for the host's welcome. The transport's own limit on a join
   * (JOIN_LIMIT_MS in transport/peer.ts) is a little shorter: it can tell why nothing came of it.
   */
  welcomeTimeoutMs: 8000,
  /** A link that never says hello is closed after this long. */
  helloTimeoutMs: 10000,
  /** A link we are closing stays open this long so the last message (reject, kick) gets through. */
  lingerMs: 400,
  /** Largest reliable message accepted from a guest / from the host, in characters. */
  maxGuestMsgChars: 2048,
  maxHostMsgChars: 65536,
} as const;
