/** @jest-environment node */
import type { RpcConnection } from "@zmkfirmware/zmk-studio-ts-client";
import { rawCustomCall } from "../src/rawCall";

/** A connection whose keyboard answers each request as `answer` decides (null: no answer). */
function fakeConnection(answer: (id: number, n: number) => number[] | null) {
  let push: (v: unknown) => void = () => {};
  const responses = new ReadableStream({
    start(c) {
      push = (v) => c.enqueue(v);
    },
  });
  let n = 0;
  const requests = new WritableStream({
    write(req: { requestId: number }) {
      const ids = answer(req.requestId, ++n);
      for (const id of ids ?? [])
        push({
          requestId: id,
          custom: { call: { payload: new Uint8Array([id & 0xff]) } },
        });
    },
  });
  return {
    conn: {
      request_writable: requests,
      request_response_readable: responses,
    } as unknown as RpcConnection,
  };
}

test("an answer that does not come times out, and the next call still gets its own answer past the late one", async () => {
  let first = 0;
  const { conn } = fakeConnection((id, n) => {
    if (n === 1) {
      first = id;
      return null; // no answer now
    }
    return [first, id]; // the late answer to the first call, then this one's
  });
  await expect(rawCustomCall(conn, 3, new Uint8Array([1]), 50)).rejects.toThrow(
    /no answer/
  );
  const out = await rawCustomCall(conn, 3, new Uint8Array([2]), 1000);
  expect(out?.[0]).toBe((first + 1) & 0xff);
});
