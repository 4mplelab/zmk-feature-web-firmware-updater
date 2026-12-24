/** @jest-environment node */
import {
  Request as StudioRequest,
  Response as StudioResponse,
} from "@zmkfirmware/zmk-studio-ts-client";
import {
  get_decoder,
  get_encoder,
} from "@zmkfirmware/zmk-studio-ts-client/framing";
import {
  Notification,
  Request,
  Response,
  SettingNotificationKind,
} from "../src/proto/cormoran/zmk/custom_settings/custom_settings";
import { WEB_FIRMWARE_UPDATER_SUBSYSTEM } from "../src/core/web-firmware-updater";
import { CUSTOM_SETTINGS_SUBSYSTEM } from "../src/useFwSettings";
import { readVersionsOverUsb } from "../src/verify";

/** One message as its bytes on the wire (Studio's framing). */
function framed(message: Uint8Array): Uint8Array {
  const parts: number[] = [];
  get_encoder().transform!(message, {
    enqueue: (c: Uint8Array) => parts.push(...c),
  } as never);
  return Uint8Array.from(parts);
}

/**
 * A keyboard on a serial port, as Web Serial gives it: closed until opened, a stream that ended is replaced by a new
 * one while the port is open, and close() refuses while a stream is locked. `answer` is the keyboard: it gets each
 * request and says what it sends back.
 */
function fakePort(
  answer: (request: StudioRequest, say: (r: StudioResponse) => void) => void
) {
  const log = { opens: 0, closes: 0 };
  let open = false;
  let readable: ReadableStream<Uint8Array> | null = null,
    writable: WritableStream<Uint8Array> | null = null;
  let toPage: ReadableStreamDefaultController<Uint8Array> | null = null;
  const say = (r: StudioResponse) =>
    toPage?.enqueue(framed(StudioResponse.encode(r).finish()));
  const port = {
    async open() {
      if (open) throw Error("The port is already open.");
      open = true;
      log.opens++;
    },
    async close() {
      if (readable?.locked || writable?.locked)
        throw new TypeError("Cannot close: a stream is locked.");
      open = false;
      readable = writable = null;
      toPage = null;
      log.closes++;
    },
    getInfo: () => ({ usbVendorId: 0x1d50, usbProductId: 0x615e }),
    get readable() {
      if (!open) return null;
      return (readable ??= new ReadableStream<Uint8Array>({
        start(c) {
          toPage = c;
        },
        cancel() {
          readable = null;
          toPage = null;
        },
      }));
    },
    get writable() {
      if (!open) return null;
      if (writable) return writable;
      const decoder = get_decoder();
      return (writable = new WritableStream<Uint8Array>({
        write(chunk) {
          decoder.transform!(chunk, {
            enqueue: (m: Uint8Array) => answer(StudioRequest.decode(m), say),
            error: (e: unknown) => {
              throw Error(String(e));
            },
          } as never);
        },
        close() {
          writable = null;
        },
        abort() {
          writable = null;
        },
      }));
    },
  };
  return { port: port as unknown as SerialPort, log };
}

// The subsystems' numbers on this keyboard (they differ from build to build).
const SETTINGS = 3,
  MODULE = 5;

/** A keyboard whose firmware lists `subsystems` and, asked for the module's settings, these `items`. */
function keyboard(
  subsystems: [number, string][],
  items: { key: string; source: number; text: string; afterMs?: number }[]
) {
  const requests: string[] = [];
  const kb = fakePort((request, say) => {
    const requestId = request.requestId;
    if (request.custom?.listCustomSubsystems) {
      requests.push("subsystems");
      say({
        requestResponse: {
          requestId,
          custom: {
            listCustomSubsystems: {
              subsystems: subsystems.map(([index, identifier]) => ({
                index,
                identifier,
                uiUrl: [],
              })),
            },
          },
        },
      });
      return;
    }
    const call = request.custom?.call;
    if (call?.subsystemIndex !== SETTINGS) return;
    const scope = Request.decode(call.payload).listSettings?.scope;
    if (!scope) return;
    requests.push(`list ${scope.customSubsystemIndex}`);
    const item = (i: (typeof items)[number]) =>
      say({
        notification: {
          custom: {
            customNotification: {
              subsystemIndex: SETTINGS,
              payload: Notification.encode(
                Notification.create({
                  setting: {
                    kind: SettingNotificationKind.SETTING_NOTIFICATION_KIND_LIST_ITEM,
                    setting: {
                      customSubsystemIndex: MODULE,
                      key: i.key,
                      source: i.source,
                      value: { stringValue: i.text },
                    },
                  },
                })
              ).finish(),
            },
          },
        },
      });
    // The connected half's items come before the answer, the other half's after it (through the connected half).
    for (const i of items) if (!i.afterMs) item(i);
    say({
      requestResponse: {
        requestId,
        custom: {
          call: {
            subsystemIndex: SETTINGS,
            payload: Response.encode(
              Response.create({ status: { affectedCount: items.length } })
            ).finish(),
          },
        },
      },
    });
    for (const i of items) if (i.afterMs) setTimeout(() => item(i), i.afterMs);
  });
  return { ...kb, requests };
}

const BOTH: [number, string][] = [
  [SETTINGS, CUSTOM_SETTINGS_SUBSYSTEM],
  [MODULE, WEB_FIRMWARE_UPDATER_SUBSYSTEM],
];

/** The port is closed a moment after the connection was ended. */
async function closed(log: { closes: number }) {
  for (let i = 0; i < 100 && !log.closes; i++)
    await new Promise((r) => setTimeout(r, 10));
  return log.closes;
}

beforeAll(() => jest.spyOn(console, "log").mockImplementation(() => {}));
afterAll(() => jest.restoreAllMocks());

test("every half's version is read over a connection of its own, and the port is closed again", async () => {
  const kb = keyboard(BOTH, [
    {
      key: "info",
      source: 0,
      text: "side=right;version=v1.1.0;compat=1;relay=1",
    },
    { key: "features", source: 0, text: "zfu1,self1" },
    {
      key: "info",
      source: 1,
      text: "side=left;version=v1.0.0;compat=1",
      afterMs: 150,
    },
  ]);
  await expect(readVersionsOverUsb(kb.port)).resolves.toEqual({
    right: "v1.1.0",
    left: "v1.0.0",
  });
  // The module's settings are asked from the settings subsystem, by the numbers this keyboard gave.
  expect(kb.requests).toEqual(["subsystems", `list ${MODULE}`]);
  expect(kb.log.opens).toBe(1);
  expect(await closed(kb.log)).toBe(1);
  // 「USB でつなぐ」 can open it again.
  expect(kb.port.readable).toBeNull();
});

test("a firmware without the module's settings: an error, and the port is closed all the same", async () => {
  const kb = keyboard([[SETTINGS, CUSTOM_SETTINGS_SUBSYSTEM]], []);
  await expect(readVersionsOverUsb(kb.port)).rejects.toThrow(
    /no zmk-feature-web-firmware-updater/
  );
  expect(await closed(kb.log)).toBe(1);
});
