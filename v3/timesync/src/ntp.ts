import { createSocket } from "node:dgram";
import { lookup } from "node:dns/promises";

const EPOCH = 2_208_988_800;
const ERA = 2 ** 32;

export function writeTimestamp(packet: Buffer, at: number, ms: number) {
  const seconds = ms / 1_000 + EPOCH;
  packet.writeUInt32BE(Math.floor(seconds) >>> 0, at);
  packet.writeUInt32BE(Math.floor((seconds % 1) * ERA), at + 4);
}

function timestamp(packet: Buffer, at: number, near: number) {
  const seconds = packet.readUInt32BE(at) + packet.readUInt32BE(at + 4) / ERA;
  return (seconds + Math.round((near / 1_000 + EPOCH - seconds) / ERA) * ERA - EPOCH) * 1_000;
}

export function readOffset(reply: Buffer, request: Buffer, sent: number, arrived: number) {
  if (reply.length < 48 || (reply[0] & 7) !== 4 || reply[0] >> 6 === 3 || reply[1] < 1 || reply[1] > 15 ||
      !reply.subarray(24, 32).equals(request.subarray(40, 48)) ||
      !reply.subarray(32, 40).some(Boolean) || !reply.subarray(40, 48).some(Boolean)) return null;
  const received = timestamp(reply, 32, sent);
  const transmitted = timestamp(reply, 40, arrived);
  return received <= transmitted ? (received - sent + transmitted - arrived) / 2_000 : null;
}

export async function measureOffset(server: string, signal: AbortSignal, port = 123): Promise<number | null> {
  try {
    const { address, family } = await lookup(server);
    if (signal.aborted) return null;
    return await new Promise((resolve) => {
      const socket = createSocket(family === 6 ? "udp6" : "udp4");
      let done = false;
      const finish = (offset: number | null) => {
        if (done) return;
        done = true;
        signal.onabort = null;
        socket.close();
        resolve(offset);
      };
      const cancel = () => finish(null);
      signal.onabort = cancel;
      socket.on("error", cancel);
      socket.connect(port, address, () => {
        if (done) return;
        const request = Buffer.alloc(48);
        request[0] = 0x23;
        const sent = Date.now();
        writeTimestamp(request, 40, sent);
        socket.on("message", (reply) => {
          const offset = readOffset(reply, request, sent, Date.now());
          if (offset !== null) finish(offset);
        });
        socket.send(request, (error) => { if (error) cancel(); });
      });
    });
  } catch {
    return null;
  }
}
