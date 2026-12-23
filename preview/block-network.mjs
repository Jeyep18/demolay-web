// The local preview must never reach Neon, Google, Cloudflare or the live website.
// Every outgoing connection from this process is refused unless it stays on this computer.
import net from "node:net";

const local = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", "::"]);

export function blockOutgoingConnections() {
  const connect = net.Socket.prototype.connect;
  if (connect.chapterPreviewGuard) return;
  const guarded = function (...args) {
    // Node passes an already normalised [options, callback] array internally.
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = typeof first === "object" && first !== null ? first : undefined;
    const pipe = options?.path ?? (typeof first === "string" && Number.isNaN(Number(first)));
    const host = options ? options.host : typeof args[1] === "string" ? args[1] : undefined;
    if (!pipe && host && !local.has(host))
      throw new Error("The local admin preview does not allow connections to other computers.");
    return connect.apply(this, args);
  };
  guarded.chapterPreviewGuard = true;
  net.Socket.prototype.connect = guarded;
}
