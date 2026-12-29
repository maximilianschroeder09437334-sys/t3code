import * as Effect from "effect/Effect";
import * as RpcClient from "effect/rpc/RpcClient";

import { WsRpcClientGroup } from "./clientGroup.ts";

export const makeWsRpcProtocolClient = RpcClient.make(WsRpcClientGroup);
type RpcClientFactory = typeof makeWsRpcProtocolClient;
export type WsRpcProtocolClient =
  RpcClientFactory extends Effect.Effect<infer Client, any, any> ? Client : never;

// A server busy for a few seconds stops answering pings. Allow 15 seconds
// without any frame before dropping the socket.
export const PING_TIMEOUT = "15 seconds";

// Phones ping half as often to save battery and data, and keep PING_TIMEOUT: a tailnet over
// DERP or a host busy with agent work answers seconds late on a live socket. Dead paths after
// a network move or a long resume are caught by the supervisor, not by this timeout.
export const MOBILE_HEARTBEAT = { pingInterval: "10 seconds" } as const;
