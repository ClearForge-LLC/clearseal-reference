// SYS-14, SYS-15: the cage a handler holds for one call. Dispatch and the reach harness both hand a handler this facade
// and end it when the handler settles (R7: one mechanism, so the harness ends a run as dispatch ends a call).

import { type Cage, CageForeign, CageRevoked, type RevokedUse } from "./cage.ts";
import { inCall, runInCall } from "./call.ts";
import { freezeFnOwn, handedError } from "./own.ts";

/** What a handler holds as its cage: a frozen plain object whose six methods call the cage behind it. It has no
 *  constructor of its own and no path back to the cage object. */
export function cageFacade(cage: Cage, onRevoked: (use: RevokedUse) => void, call: object): Facade {
  let revoked = false;
  // SYS-14 (R1): once revoked, each operation refuses before it reaches the cage, as the node's row. SYS-15 (R2): so
  // does a use from another call, or from outside every call, while this one runs.
  // SYS-21 (FEEDBACK F108): what the hook throws reaches the handler only as handedError hands it.
  const heard = (use: RevokedUse): void => {
    try {
      onRevoked(use);
    } catch (err) {
      throw handedError(err);
    }
  };
  const live = (kind: RevokedUse["kind"], op: string): void => {
    if (revoked) {
      const use: RevokedUse = { kind, op };
      heard(use);
      throw new CageRevoked(use);
    }
    if (!inCall(call)) {
      const use: RevokedUse = { kind, op, foreign: true };
      heard(use);
      throw new CageForeign(use);
    }
  };
  // SYS-21 (R13-2): each method a handler holds is frozen with the object that holds it.
  const frozen = freezeFnOwn;
  return {
    cage: Object.freeze({
      open: frozen(async (path: string, mode?: string) => {
        live("fs", "open");
        return cage.open(path, mode);
      }),
      replace: frozen(async (path: string, bytes: Uint8Array) => {
        live("fs", "replace");
        return cage.replace(path, bytes);
      }),
      list: frozen(async (path: string) => {
        live("fs", "list");
        return cage.list(path);
      }),
      connect: frozen(async (host: string, port: number) => {
        live("net", "connect");
        return cage.connect(host, port);
      }),
      service: frozen(async (name: string) => {
        live("svc", "service");
        return cage.service(name);
      }),
      // R3: as every other method, only for its own call while that call runs.
      reached: frozen(() => {
        live("cage", "reached");
        return cage.reached();
      }),
    }),
    revoke: () => {
      revoked = true;
    },
    run: (fn) => runInCall(call, fn),
  };
}

/** The handler's cage for one call, and its end (SYS-14). */
export interface Facade {
  readonly cage: Cage;
  readonly revoke: () => void;
  /** Runs `fn` inside the call's token (SYS-15). */
  readonly run: <T>(fn: () => T) => T;
}
