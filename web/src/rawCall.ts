import type { RpcConnection } from "@zmkfirmware/zmk-studio-ts-client";

/**
 * A call to a custom subsystem that may time out without blocking the connection. zmk-studio-ts-client's call_rpc
 * holds its lock until an answer comes, so one lost answer stops every later call. This one takes the response stream
 * only while it waits, matches the answer by its request id, and passes over answers to earlier calls that came late.
 * It must not run while a call_rpc waits (the self-update is the only caller during an update).
 */
let nextId = 0x40000000; // apart from call_rpc's ids, which count from 0

export async function rawCustomCall(
  conn: RpcConnection,
  subsystemIndex: number,
  payload: Uint8Array,
  timeoutMs: number
): Promise<Uint8Array | null> {
  const requestId = nextId++;
  const writer = conn.request_writable.getWriter();
  try {
    await writer.write({
      requestId,
      custom: { call: { subsystemIndex, payload } },
    } as never);
  } finally {
    writer.releaseLock();
  }
  const reader = conn.request_response_readable.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Error(`no answer in ${timeoutMs} ms`)),
      timeoutMs
    );
  });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), late]);
      if (done || !value) throw Error("the connection closed");
      if (value.requestId !== requestId) continue; // a late answer to an earlier call
      return value.custom?.call?.payload ?? null;
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock(); // a read still waiting ends; what arrives later stays for the next reader
  }
}
