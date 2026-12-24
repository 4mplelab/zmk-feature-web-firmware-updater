import type {
  Request,
  RequestResponse,
  RpcConnection,
} from "@zmkfirmware/zmk-studio-ts-client";

/**
 * A request that may time out without blocking the connection. zmk-studio-ts-client's call_rpc holds its lock until
 * an answer comes, so one lost answer stops every later call (the lock is one for the whole page, not one a
 * connection). This one takes the response stream only while it waits, matches the answer by its request id, and
 * passes over answers to earlier calls that came late. It must not run while a call_rpc waits on the same connection
 * (the self-update is the only caller during an update).
 */
let nextId = 0x40000000; // apart from call_rpc's ids, which count from 0

export async function rawCall(
  conn: RpcConnection,
  request: Omit<Request, "requestId">,
  timeoutMs: number
): Promise<RequestResponse> {
  const requestId = nextId++;
  const writer = conn.request_writable.getWriter();
  try {
    await writer.write({ ...request, requestId });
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
      return value;
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock(); // a read still waiting ends; what arrives later stays for the next reader
  }
}

/** The same, to a custom subsystem: the payload of its answer. */
export async function rawCustomCall(
  conn: RpcConnection,
  subsystemIndex: number,
  payload: Uint8Array,
  timeoutMs: number
): Promise<Uint8Array | null> {
  const answer = await rawCall(
    conn,
    { custom: { call: { subsystemIndex, payload } } },
    timeoutMs
  );
  return answer.custom?.call?.payload ?? null;
}
