import { useContext, useMemo } from "react";
import {
  ZMKAppContext,
  useCustomSubsystem,
} from "@cormoran/zmk-studio-react-hook";
import {
  Notification,
  Request,
  Response,
  SettingNotificationKind,
  SettingWriteMode,
} from "./proto/cormoran/zmk/custom_settings/custom_settings";
import {
  WEB_FIRMWARE_UPDATER_SUBSYSTEM,
  SOURCE_ALL,
  type FwSettings,
} from "./core/web-firmware-updater";
import { rawCustomCall } from "./rawCall";

// zmk-feature-custom-settings registers its Studio subsystem under this name (one underscore).
export const CUSTOM_SETTINGS_SUBSYSTEM = "cormoran_custom_settings";
// Split halves answer a list request with notifications that can arrive after the RPC response, so the list is
// complete once no item arrived for a while. Both timers start at the response.
const LIST_QUIET_MS = 600;
const LIST_MAX_WAIT_MS = 8000;

/**
 * The module's settings as the keyboard lists them (FwSettings.list): `call` sends a request to
 * zmk-feature-custom-settings, `listen` hears that subsystem's notifications until the function it returns is called.
 */
export async function listSettings(
  call: (request: Request) => Promise<Response | null>,
  listen: (heard: (payload: Uint8Array) => void) => () => void,
  moduleIndex: number,
  key?: string
): Promise<{ key: string; source: number; text: string }[]> {
  const found: { key: string; source: number; text: string }[] = [];
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  let quiet: ReturnType<typeof setTimeout> | undefined,
    max: ReturnType<typeof setTimeout> | undefined;
  let responded = false;
  const restart = () => {
    if (!responded) return;
    clearTimeout(quiet);
    quiet = setTimeout(finish, LIST_QUIET_MS);
  };
  const off = listen((payload) => {
    const s = Notification.decode(payload).setting;
    if (
      s?.kind !== SettingNotificationKind.SETTING_NOTIFICATION_KIND_LIST_ITEM ||
      !s.setting
    )
      return;
    const item = s.setting;
    if (
      item.customSubsystemIndex !== moduleIndex ||
      (key !== undefined && item.key !== key)
    )
      return;
    found.push({
      key: item.key ?? "",
      source: item.source ?? 0,
      text: item.value?.stringValue ?? "",
    });
    restart();
  });
  try {
    const resp = await call({
      listSettings: {
        scope: {
          customSubsystemIndex: moduleIndex,
          ...(key !== undefined ? { key } : {}),
          source: SOURCE_ALL,
        },
        requireMeta: false,
        requireDefault: false,
      },
    });
    if (resp?.error) throw new Error(resp.error.message || "List failed");
    responded = true;
    max = setTimeout(finish, LIST_MAX_WAIT_MS);
    restart();
    await done;
  } finally {
    off();
    clearTimeout(quiet);
    clearTimeout(max);
  }
  return found;
}

/**
 * The module's settings (FwSettings) over the Studio connection, through zmk-feature-custom-settings. null until the
 * keyboard's subsystems are known; `available` false when the firmware has no zmk-feature-web-firmware-updater.
 */
export function useFwSettings(): {
  settings: FwSettings | null;
  available: boolean;
  missingCustomSettings: boolean;
} {
  const zmkApp = useContext(ZMKAppContext);
  const { subsystem, call } = useCustomSubsystem(CUSTOM_SETTINGS_SUBSYSTEM, {
    encode: (r: Request) => Request.encode(Request.create(r)).finish(),
    decode: Response.decode,
  });
  const moduleIndex = zmkApp?.findSubsystem(
    WEB_FIRMWARE_UPDATER_SUBSYSTEM
  )?.index;

  const settings = useMemo<FwSettings | null>(() => {
    if (!zmkApp || !subsystem || moduleIndex === undefined) return null;
    return {
      list: (key) =>
        listSettings(
          call,
          (heard) =>
            zmkApp.onNotification({
              type: "custom",
              subsystemIndex: subsystem.index,
              callback: (notification) => heard(notification.payload),
            }),
          moduleIndex,
          key
        ),
      async write(key, source, value) {
        // MEMORY: the bootloader request must never stay in flash.
        const resp = await call({
          writeSetting: {
            setting: { customSubsystemIndex: moduleIndex, key, source },
            value: { int32Value: value },
            mode: SettingWriteMode.SETTING_WRITE_MODE_MEMORY,
          },
        });
        if (!resp || resp.error) throw new Error(resp?.error?.message || key);
      },
      // The self-update: a call that can time out without stopping the connection (rawCall.ts).
      call: (payload, timeout) => {
        const connection = zmkApp.state.connection;
        if (!connection) throw Error("not connected");
        return rawCustomCall(connection, moduleIndex, payload, timeout);
      },
    };
  }, [zmkApp, subsystem, moduleIndex, call]);

  // The firmware has the module but not zmk-feature-custom-settings' Studio subsystem: nothing can be read.
  const missingCustomSettings =
    !!zmkApp?.findSubsystem(WEB_FIRMWARE_UPDATER_SUBSYSTEM) &&
    !zmkApp?.findSubsystem(CUSTOM_SETTINGS_SUBSYSTEM);
  return {
    settings,
    available: moduleIndex !== undefined,
    missingCustomSettings,
  };
}
