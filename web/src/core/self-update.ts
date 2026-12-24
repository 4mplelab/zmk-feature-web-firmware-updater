/**
 * Updating a half without its bootloader (firmware with the "self1" feature; src/self_update.c): the image is sent in
 * small pieces over the app's Studio connection into the half's external flash, checked, then the half copies it over
 * itself and restarts. The other half of a split keyboard gets the same pieces through the connected half (over the
 * split link), so it needs no cable.
 *
 * One call to the module's Studio subsystem per operation. Payload: op (1), target (1: 0 this half, 1 the other half),
 * a (4, LE), b (4, LE), data. Answer: op (1), error (4, LE, a negative errno; 0: done).
 *
 * An answer can be lost (seen once in about 12,000 relayed pieces): a call that gets none in time, or that the connected
 * half could not relay in time (ETIMEDOUT), is sent again. The firmware takes a piece it already has again without harm.
 */
import type { FirmwareImage } from "./serial-dfu.ts";

/** Sends one payload to the module's Studio subsystem and returns its answer (the app's connection does it). */
export type SelfCall = (
  payload: Uint8Array,
  timeoutMs: number
) => Promise<Uint8Array | null>;

export const SELF_FEATURE = "self1";
export const SELF_THIS = 0,
  SELF_OTHER = 1;
const OP_BEGIN = 1,
  OP_DATA = 2,
  OP_CHECK = 3,
  OP_APPLY = 4;
/** Image bytes per call (src/self_update.h ZFU_SELF_CHUNK). */
export const SELF_CHUNK = 192;
/** Tries per operation (the first and the resends). */
export const SELF_TRIES = 4;
const ETIMEDOUT = -116,
  EBUSY = -16,
  EIO = -5; // an empty answer

/**
 * How long a half takes, after its answer to "apply", to copy the image over itself and start it (ms): src/self_update.c
 * erases and writes each 4 KB page of the nRF52840 (85 ms + 42 ms at most), then checks and restarts. A power cut in
 * this time leaves the half in its bootloader (the .uf2 can be copied there), so the screen says to keep it plugged in.
 */
export function selfCopyMs(bytes: number): number {
  return Math.ceil(bytes / 4096) * 150 + 5000;
}

/** The keyboard refused an operation (`code`: its negative errno). */
export class SelfUpdateError extends Error {
  readonly op: number;
  readonly code: number;
  constructor(op: number, code: number) {
    super(`self-update: op ${op} failed (${code})`);
    this.op = op;
    this.code = code;
  }
  /** Refused at the start: this half cannot update itself (use the bootloader instead). */
  get atStart() {
    return this.op === OP_BEGIN;
  }
  /** Studio is locked (EACCES). */
  get locked() {
    return this.code === -13;
  }
}

/** The update of a half was stopped between two pieces (stop() said so): nothing was changed on it. */
export class SelfUpdateStopped extends Error {
  constructor() {
    super("self-update: stopped");
  }
}

export function crc32(data: Uint8Array): number {
  let c = ~0;
  for (const x of data) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

async function once(
  call: SelfCall,
  target: number,
  o: number,
  a: number,
  b: number,
  data: Uint8Array = new Uint8Array()
): Promise<void> {
  const p = new Uint8Array(10 + data.length);
  const dv = new DataView(p.buffer);
  p[0] = o;
  p[1] = target;
  dv.setUint32(2, a, true);
  dv.setUint32(6, b, true);
  p.set(data, 10);
  // The other half answers through the split link; its check reads the whole image.
  const answer = await call(p, target === SELF_OTHER ? 15000 : 8000);
  if (!answer || answer.length < 5) throw new SelfUpdateError(o, EIO);
  const code = new DataView(
    answer.buffer,
    answer.byteOffset,
    answer.length
  ).getInt32(1, true);
  if (code) throw new SelfUpdateError(o, code);
}

/** No answer (the call failed or timed out), or the other half's answer did not come back through the connected one. */
const lost = (e: unknown) =>
  !(e instanceof SelfUpdateError) ||
  e.code === ETIMEDOUT ||
  e.code === EBUSY ||
  e.code === EIO;

async function op(
  call: SelfCall,
  target: number,
  o: number,
  a: number,
  b: number,
  data?: Uint8Array
): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      return await once(call, target, o, a, b, data);
    } catch (e) {
      // The connected half restarts right after it accepts the copy, and its answer may not get out: sent once more
      // (the first may have been lost on the way), then no answer means it is restarting.
      if (
        o === OP_APPLY &&
        target === SELF_THIS &&
        !(e instanceof SelfUpdateError)
      ) {
        if (tries >= 2) return;
        continue;
      }
      if (tries >= SELF_TRIES || !lost(e)) throw e;
    }
  }
}

/**
 * Send `image` to a half, check it there, and have the half copy it and restart. Returns once the half has accepted
 * the copy (it restarts about 0.3 s later). A SelfUpdateError with `atStart` means the half cannot do it: nothing was
 * changed.
 */
export async function selfUpdate(
  call: SelfCall,
  target: number,
  image: FirmwareImage,
  onProgress: (sent: number, total: number) => void,
  stop: () => boolean = () => false
): Promise<void> {
  const { data } = image;
  const start = new Uint8Array(4);
  new DataView(start.buffer).setUint32(0, image.start, true);
  await op(call, target, OP_BEGIN, data.length, crc32(data), start);
  onProgress(0, data.length);
  for (let off = 0; off < data.length; off += SELF_CHUNK) {
    if (stop()) throw new SelfUpdateStopped();
    await op(
      call,
      target,
      OP_DATA,
      off,
      0,
      data.subarray(off, off + SELF_CHUNK)
    );
    onProgress(Math.min(off + SELF_CHUNK, data.length), data.length);
  }
  await op(call, target, OP_CHECK, 0, 0);
  await op(call, target, OP_APPLY, 0, 0);
}

/** What windowSelfCall needs of a half's small serial port (web-firmware-updater.ts openWindow). */
export interface WindowLines {
  ask(line: string, timeoutMs?: number): Promise<string>;
}

/**
 * The same operations over a half's own USB serial port (its "window", src/web_firmware_updater.c), for a half that is
 * plugged in: "zfu1 self begin|data|check|apply …" lines, answered "zfu1 self <error>". Always this half (target 0).
 */
export function windowSelfCall(window: WindowLines): SelfCall {
  return async (payload, timeoutMs) => {
    const dv = new DataView(payload.buffer, payload.byteOffset, payload.length);
    const o = payload[0],
      a = dv.getUint32(2, true),
      b = dv.getUint32(6, true),
      data = payload.subarray(10);
    const hex = (n: number) => n.toString(16);
    let line: string;
    if (o === OP_BEGIN)
      line = `zfu1 self begin ${hex(a)} ${hex(b)}${data.length >= 4 ? " " + hex(dv.getUint32(10, true)) : ""}`;
    else if (o === OP_DATA)
      line = `zfu1 self data ${hex(a)} ${btoa(String.fromCharCode(...data))}`;
    else if (o === OP_CHECK) line = "zfu1 self check";
    else {
      // The copy needs the nonce of a fresh info reply, as boot and wipe do.
      const nonce = /nonce=([0-9a-f]+)/.exec(
        await window.ask("zfu1 info", timeoutMs)
      )?.[1];
      line = `zfu1 self apply ${nonce ?? "0"}`;
    }
    const reply = /^zfu1 self (-?\d+)$/.exec(await window.ask(line, timeoutMs));
    if (!reply) return null;
    const out = new Uint8Array(5);
    out[0] = o;
    new DataView(out.buffer).setInt32(1, Number(reply[1]), true);
    return out;
  };
}
