// What each server message does on the client: src/net/net.ts looks a message up here by its kind. The connection's
// own (welcome, snapshots, clock, death, teleports) stay in Net; the rest are split by what they're about.
import type { ServerMsg } from '../../shared/protocol.ts';
import type { Net } from './net.ts';

/** A handler for each message kind in `T`, given the connection and the message. */
export type Handlers<T extends ServerMsg['t'] = ServerMsg['t']> = { [K in T]: (net: Net, msg: Extract<ServerMsg, { t: K }>) => void };
