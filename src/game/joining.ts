/** A join that can be called off: what the Cancel button needs while the room has not answered yet. */
import { TransportError, type GuestMsg, type Link, type Transport } from '@/core/net';

export interface CancellableJoin {
  /** Use this for the join. Once the join has settled it is the plain transport again. */
  transport: Transport;
  /**
   * Gives the join up: connections it has made say goodbye and close, one still on its way is
   * closed when it arrives, and no new ones are made. The room never hears of a player who changed
   * their mind, or is told at once that they left, so the next attempt finds its seat free.
   */
  cancel(): void;
  /** The join is over (got in, or failed): from here cancel() does nothing. */
  settled(): void;
}

export function cancellableJoin(inner: Transport): CancellableJoin {
  const links: Link[] = [];
  let state: 'joining' | 'cancelled' | 'settled' = 'joining';
  const calledOff = (): TransportError => new TransportError('closed', 'The join was called off.');
  return {
    transport: {
      host: (code, generation) => inner.host(code, generation),
      async join(code, generation) {
        if (state === 'cancelled') throw calledOff();
        const link = await inner.join(code, generation);
        // Asked again: the player may have changed their mind while the connection was made.
        if ((state as string) === 'cancelled') {
          link.close();
          throw calledOff();
        }
        if (state === 'joining') links.push(link);
        return link;
      },
    },
    cancel() {
      if (state !== 'joining') return;
      state = 'cancelled';
      const bye: GuestMsg = { t: 'bye' };
      for (const link of links.splice(0)) {
        link.send('reliable', JSON.stringify(bye));
        link.close();
      }
    },
    settled() {
      if (state !== 'joining') return;
      state = 'settled';
      links.length = 0;
    },
  };
}
