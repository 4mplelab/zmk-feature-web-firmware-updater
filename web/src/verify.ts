import { create_rpc_connection } from "@zmkfirmware/zmk-studio-ts-client";
import { connectToSerialPort } from "@cormoran/zmk-studio-react-hook";
import {
  Request,
  Response,
} from "./proto/cormoran/zmk/custom_settings/custom_settings";
import {
  readKeyboard,
  WEB_FIRMWARE_UPDATER_SUBSYSTEM,
  type Side,
} from "./core/web-firmware-updater";
import { rawCall, rawCustomCall } from "./rawCall";
import { CUSTOM_SETTINGS_SUBSYSTEM, listSettings } from "./useFwSettings";

/** How long one answer of the keyboard is waited for (ms). */
const ANSWER_MS = 3000;

/**
 * After a self-update: every half's version, over a Studio connection of its own to the port the connected half came
 * back on (the page's connection ended when that half restarted). Closed again at once, so 「USB でつなぐ」 opens the
 * port as before. Nothing here needs Studio unlocked (the keyboard is locked again after its restart). The calls do
 * not go through call_rpc: its lock is one for the page, and a call left waiting on the connection that ended would
 * hold it.
 */
export async function readVersionsOverUsb(
  port: SerialPort
): Promise<Partial<Record<Side, string>>> {
  const transport = await connectToSerialPort(port);
  // Ended by this signal: the connection's streams let go of the port's, and the transport then closes the port.
  const end = new AbortController();
  const conn = create_rpc_connection(transport, { signal: end.signal });
  try {
    const subsystems =
      (await rawCall(conn, { custom: { listCustomSubsystems: {} } }, ANSWER_MS))
        .custom?.listCustomSubsystems?.subsystems ?? [];
    const indexOf = (identifier: string) =>
      subsystems.find((s) => s.identifier === identifier)?.index;
    const settingsIndex = indexOf(CUSTOM_SETTINGS_SUBSYSTEM),
      moduleIndex = indexOf(WEB_FIRMWARE_UPDATER_SUBSYSTEM);
    if (settingsIndex === undefined || moduleIndex === undefined)
      throw Error("no zmk-feature-web-firmware-updater");

    // The list's items come as notifications of zmk-feature-custom-settings.
    const heard = new Set<(payload: Uint8Array) => void>();
    const notifications = conn.notification_readable.getReader();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await notifications.read();
          if (done) break;
          const n = value.custom?.customNotification;
          if (n?.subsystemIndex === settingsIndex)
            heard.forEach((h) => h(n.payload));
        }
      } catch {
        /* the connection ended */
      }
    })();

    const kb = await readKeyboard({
      list: (key) =>
        listSettings(
          async (request) => {
            const answer = await rawCustomCall(
              conn,
              settingsIndex,
              Request.encode(Request.create(request)).finish(),
              ANSWER_MS
            );
            return answer ? Response.decode(answer) : null;
          },
          (h) => {
            heard.add(h);
            return () => heard.delete(h);
          },
          moduleIndex,
          key
        ),
      write: () => Promise.reject(Error("read only")),
    });
    return Object.fromEntries(kb.halves.map((h) => [h.side, h.version]));
  } finally {
    end.abort();
  }
}
