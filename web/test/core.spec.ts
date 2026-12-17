import { createHash } from "node:crypto";
import {
  appEndOf,
  checkImage,
  compareHalves,
  downloadHalf,
  fetchManifest,
  imageHalf,
  isDisconnect,
  newPort,
  parseInfo,
  parseWindowReply,
  isMac,
  localDate,
  readKeyboard,
  requestBootloader,
  sourceFolder,
  windowCommand,
  type FirmwareManifest,
  type FwSettings,
} from "../src/core/web-firmware-updater";
import { setText } from "../src/core/text";
import { Updater, type Step } from "../src/core/updater";

function uf2(start: number, size = 300): Uint8Array {
  const data = new Uint8Array(size).map((_, i) => i & 0xff),
    n = Math.ceil(size / 256),
    out = new Uint8Array(n * 512),
    v = new DataView(out.buffer);
  for (let i = 0; i < n; i++) {
    const o = i * 512,
      chunk = data.subarray(i * 256, i * 256 + 256);
    [
      0x0a324655,
      0x9e5d5157,
      0x2000,
      start + i * 256,
      chunk.length,
      i,
      n,
      0xada52840,
    ].forEach((x, k) => v.setUint32(o + k * 4, x, true));
    out.set(chunk, o + 32);
    v.setUint32(o + 508, 0x0ab16f30, true);
  }
  return out;
}
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function mockFetch(served: Record<string, Uint8Array | object>) {
  const asked: string[] = [];
  global.fetch = (async (url: string) => {
    asked.push(url);
    const body = served[url];
    if (!body) return { ok: false, status: 404 };
    return body instanceof Uint8Array
      ? { ok: true, status: 200, arrayBuffer: async () => body.slice().buffer }
      : { ok: true, status: 200, json: async () => body };
  }) as unknown as typeof fetch;
  return asked;
}

afterEach(() =>
  setText((s, ...v) =>
    typeof s === "string"
      ? s
      : s.reduce((a, p, i) => a + p + (i < v.length ? String(v[i]) : ""), "")
  )
);

describe("what a half reports", () => {
  test("info", () => {
    expect(parseInfo("side=left;version=v2.1.2;compat=1", 3)).toEqual({
      side: "left",
      version: "v2.1.2",
      compat: 1,
      source: 3,
    });
    expect(parseInfo("side=unibody;version=dev;compat=2", 0)?.side).toBe(
      "unibody"
    );
    expect(parseInfo("side=top;version=v1;compat=1", 0)).toBeNull();
    expect(parseInfo("side=left;compat=x", 0)).toBeNull();
  });

  test("a split central says whether it relays the other half", () => {
    expect(parseInfo("side=right;version=v1;compat=1;relay=1", 0)?.relay).toBe(
      true
    );
    expect(parseInfo("side=right;version=v1;compat=1;relay=0", 0)?.relay).toBe(
      false
    );
    expect(parseInfo("side=left;version=v1;compat=1", 1)).not.toHaveProperty(
      "relay"
    );
  });

  test("halves: same, another version, another compatibility number", () => {
    const r = {
      side: "right" as const,
      version: "v2.2.0",
      compat: 1,
      source: 0,
    };
    expect(compareHalves([r])).toBe("one");
    expect(compareHalves([r, { ...r, side: "left", source: 1 }])).toBe("same");
    expect(
      compareHalves([r, { ...r, side: "left", version: "v2.1.0", source: 1 }])
    ).toBe("version");
    expect(
      compareHalves([
        r,
        { ...r, side: "left", version: "v2.1.0", compat: 2, source: 1 },
      ])
    ).toBe("compat");
  });

  test("the keyboard: every half's info, and the rest from the connected one", async () => {
    const values: Record<string, { source: number; text: string }[]> = {
      info: [
        { source: 1, text: "side=left;version=v9;compat=1" },
        { source: 0, text: "side=right;version=v9;compat=1" },
      ],
      features: [
        { source: 0, text: "zfu1,rip-alt" },
        { source: 1, text: "zfu1" },
      ],
      product: [{ source: 0, text: "lism" }],
      bootloader: [{ source: 0, text: "adafruit-nrf52" }],
      source: [{ source: 0, text: "gh:4mplelab/zmk-config-LisM" }],
    };
    let lists = 0;
    const settings: FwSettings = {
      list: async (key) => {
        lists++;
        return Object.entries(values)
          .filter(([k]) => key === undefined || k === key)
          .flatMap(([k, items]) => items.map((v) => ({ key: k, ...v })));
      },
      write: async () => {},
    };
    const kb = await readKeyboard(settings);
    expect(lists).toBe(1); // every key in one request
    expect(kb.halves.map((h) => h.side)).toEqual(["right", "left"]);
    expect(kb.central?.side).toBe("right");
    expect(kb.features).toEqual(["zfu1", "rip-alt"]);
    expect([kb.product, kb.bootloader, kb.source]).toEqual([
      "lism",
      "adafruit-nrf52",
      "gh:4mplelab/zmk-config-LisM",
    ]);
  });

  test("a list without the connected half is read again", async () => {
    let calls = 0;
    const settings: FwSettings = {
      list: async () =>
        ++calls > 1
          ? [
              {
                key: "info",
                source: 0,
                text: "side=right;version=v9;compat=1;relay=1",
              },
            ]
          : [],
      write: async () => {},
    };
    const kb = await readKeyboard(settings, 2, 0);
    expect(calls).toBe(2);
    expect(kb.central?.relay).toBe(true);
    const none: FwSettings = { list: async () => [], write: async () => {} };
    expect((await readKeyboard(none, 2, 0)).halves).toEqual([]);
  });

  test("the bootloader request: 1 reboots, 2 erases the settings first", async () => {
    const sent: unknown[] = [];
    const settings: FwSettings = {
      list: async () => [],
      write: async (key, source, value) => {
        sent.push([key, source, value]);
      },
    };
    await requestBootloader(settings, 1, false);
    await requestBootloader(settings, 0, true);
    expect(sent).toEqual([
      ["bootloader_request", 1, 1],
      ["bootloader_request", 0, 2],
    ]);
  });

  test("the connected half may drop the connection before answering its own request", async () => {
    const failing = (error: Error): FwSettings => ({
      list: async () => [],
      write: async () => {
        throw error;
      },
    });
    const abort = Object.assign(new Error("signal is aborted without reason"), {
      name: "AbortError",
    });
    await requestBootloader(failing(abort), 0, false);
    await expect(requestBootloader(failing(abort), 1, false)).rejects.toThrow(
      /aborted/
    );
    await expect(
      requestBootloader(failing(new Error("Unlock required")), 0, false)
    ).rejects.toThrow(/Unlock required/);
    expect(
      isDisconnect(Object.assign(new Error("lost"), { name: "NetworkError" }))
    ).toBe(true);
    expect(isDisconnect(new Error("connection closed by the keyboard"))).toBe(
      false
    );
  });
});

describe("where the newest firmware is", () => {
  test("gh: and url: sources", () => {
    expect(sourceFolder("gh:4mplelab/zmk-config-LisM")).toBe(
      "https://4mplelab.github.io/zmk-config-LisM/"
    );
    expect(sourceFolder("gh:Taro/zmk-config")).toBe(
      "https://taro.github.io/zmk-config/"
    );
    expect(sourceFolder("gh:taro/Taro.github.io")).toBe(
      "https://taro.github.io/"
    );
    expect(sourceFolder("url:https://fw.example.com/lism")).toBe(
      "https://fw.example.com/lism/"
    );
    expect(sourceFolder("url:http://fw.example.com/lism/")).toBeNull();
    expect(sourceFolder("")).toBeNull();
    expect(sourceFolder("gh:no-repo")).toBeNull();
  });

  test("a list for another keyboard is refused", async () => {
    mockFetch({
      "https://x.example/fw/firmware.json": {
        product: "lism_pro",
        tag: "v9",
        published: "",
        files: [],
      },
    });
    await expect(
      fetchManifest("https://x.example/fw/", "lism")
    ).rejects.toThrow(/lism_pro/);
    await expect(
      fetchManifest("https://x.example/fw/", "lism_pro")
    ).resolves.toMatchObject({ tag: "v9" });
  });

  test("an unreachable site is said by name", async () => {
    global.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await expect(fetchManifest("https://x.example/fw")).rejects.toThrow(
      /x\.example につながらない/
    );
  });

  test("a half is checked before it is used, and only from the list's own site", async () => {
    const right = uf2(0x26000),
      wrong = uf2(0x28000);
    const file = (
      side: "left" | "right",
      bytes: Uint8Array,
      path = `v9/${side}.uf2`
    ) => ({
      artifact: side,
      kind: "keyboard" as const,
      side,
      role: null,
      path,
      size: bytes.length,
      sha256: sha(bytes),
      start: "0x26000",
    });
    const manifest: FirmwareManifest = {
      product: "p",
      tag: "v9",
      published: "",
      files: [file("right", right), file("left", wrong)],
    };
    const asked = mockFetch({
      "https://x.example/fw/v9/right.uf2": right,
      "https://x.example/fw/v9/left.uf2": wrong,
    });
    expect(
      (await downloadHalf("https://x.example/fw", manifest, "right", "central"))
        .image.start
    ).toBe(0x26000);
    await expect(
      downloadHalf("https://x.example/fw/", manifest, "left", "peripheral")
    ).rejects.toThrow(/開始アドレス/);
    const elsewhere = {
      ...manifest,
      files: [file("right", right, "https://other.example/r.uf2")],
    };
    asked.length = 0;
    await expect(
      downloadHalf("https://x.example/fw", elsewhere, "right", "central")
    ).rejects.toThrow(/別のサイト/);
    expect(asked).toEqual([]);
  });

  test("a unibody keyboard's file", async () => {
    const bytes = uf2(0x27000);
    mockFetch({ "https://x.example/fw/v9/kb.uf2": bytes });
    const manifest: FirmwareManifest = {
      product: "kb",
      tag: "v9",
      published: "",
      files: [
        {
          artifact: "kb",
          kind: "keyboard",
          side: "unibody",
          role: null,
          path: "v9/kb.uf2",
          size: bytes.length,
          sha256: sha(bytes),
          start: "0x27000",
        },
      ],
    };
    expect(
      (
        await downloadHalf(
          "https://x.example/fw",
          manifest,
          "unibody",
          "central"
        )
      ).name
    ).toBe("kb.uf2");
  });
});

describe("checks before writing", () => {
  test("the other half's image, or one into the settings storage", () => {
    const info = (side: string) =>
      new TextEncoder().encode(
        `\u0000xx side=${side};version=v9;compat=1\u0000`
      );
    const image = (bytes: Uint8Array) => {
      const data = new Uint8Array(1024).fill(0xff);
      data.set(bytes, 100);
      return { start: 0x27000, data };
    };
    expect(imageHalf(image(info("left")))).toEqual({
      side: "left",
      version: "v9",
    });
    expect(() => checkImage(image(info("right")), "left")).toThrow(
      /右手用です。左手には書けません/
    );
    checkImage(image(new Uint8Array(4)), "right");
    expect(() =>
      checkImage(
        { start: 0xe3000, data: new Uint8Array(0x1001) },
        "left",
        0xe4000
      )
    ).toThrow(/大きすぎます/);
    expect(appEndOf({ firmware: { appEnd: "0xe4000" } })).toBe(0xe4000);
    expect(appEndOf({ firmware: {} })).toBeUndefined();
  });

  test("the app's translations are used", () => {
    setText((s) => `EN(${typeof s === "string" ? s : s.join("{}")})`);
    expect(() =>
      checkImage(
        { start: 0xe3000, data: new Uint8Array(0x1001) },
        "left",
        0xe4000
      )
    ).toThrow(/^EN\(/);
  });
});

describe("the USB window and ports", () => {
  test("zfu1 replies", () => {
    expect(
      parseWindowReply(
        "zfu1 info side=left;version=dev;compat=2;nonce=0a1b2c3d"
      )
    ).toEqual({
      side: "left",
      version: "dev",
      compat: 2,
      source: 0,
      nonce: "0a1b2c3d",
    });
    expect(
      parseWindowReply(
        "zfu1 info side=left;version=v2.1.1;compat=1;product=lism;bootloader=adafruit-nrf52;source=url:https://fw.example.com/kb/?a=b;features=zfu1,rip-alt;nonce=0a1b2c3d"
      )
    ).toEqual({
      side: "left",
      version: "v2.1.1",
      compat: 1,
      source: 0,
      nonce: "0a1b2c3d",
      product: "lism",
      bootloader: "adafruit-nrf52",
      updateSource: "url:https://fw.example.com/kb/?a=b",
      features: ["zfu1", "rip-alt"],
    });
    expect(parseWindowReply("lism side=left;version=dev;compat=2")).toBeNull();
    expect(
      parseWindowReply("zfu1 info side=left;version=dev;compat=2")
    ).toBeNull();
    expect(windowCommand("wipe", "0a1b2c3d")).toBe("zfu1 wipe 0a1b2c3d");
  });

  test("a Mac is told apart from other computers", () => {
    const set = (platform: string) =>
      Object.defineProperty(navigator, "platform", {
        value: platform,
        configurable: true,
      });
    set("MacIntel");
    expect(isMac()).toBe(true);
    set("Win32");
    expect(isMac()).toBe(false);
  });

  test("the bootloader is the one port that appeared after the request", async () => {
    const port = (vid: number) =>
      ({
        getInfo: () => ({ usbVendorId: vid, usbProductId: 0x45 }),
      }) as unknown as SerialPort;
    const old = port(0x2886),
      fresh = port(0x2886),
      other = port(0x2886),
      keyboard = port(0x1d50);
    let ports: SerialPort[] = [];
    Object.defineProperty(navigator, "serial", {
      value: { getPorts: async () => ports },
      configurable: true,
    });
    const filters = [{ usbVendorId: 0x2886 }];
    ports = [old, keyboard];
    expect(await newPort(filters, 0, [old, keyboard])).toBeNull();
    ports = [old, keyboard, fresh];
    expect(await newPort(filters, 0, [old, keyboard])).toBe(fresh);
    ports = [old, fresh, other];
    expect(await newPort(filters, 0, [old])).toBeNull();
  });
});

describe("the steps (demo, nothing written)", () => {
  jest.setTimeout(20000);
  const run = async (central: "right" | "unibody") => {
    const seen: Step["at"][] = [];
    const u = new Updater(
      {
        central,
        folder: null,
        wipe: false,
        rebootCentral: async () => {},
        demo: { tag: "v9" },
      },
      () => {
        if (seen[seen.length - 1] !== u.step.at) seen.push(u.step.at);
      }
    );
    await u.start();
    await u.start(); // a second call (StrictMode) does nothing
    expect(u.step.at).toBe("pick");
    await u.pick();
    return { u, seen };
  };

  test("a split keyboard: the connected half, then the other one", async () => {
    const { u, seen } = await run("right");
    expect(u.step).toEqual({ at: "plug", side: "left" });
    await u.peripheralPlugged();
    expect(u.step.at).toBe("done");
    expect(seen).toEqual([
      "prepare",
      "reboot",
      "pick",
      "write",
      "plug",
      "reboot",
      "write",
      "done",
    ]);
  });

  test("a unibody keyboard: done after its one write", async () => {
    const { u } = await run("unibody");
    expect(u.peripheral).toBeNull();
    expect(u.step.at).toBe("done");
  });
});

test("a UTC time is shown as the viewer's own day", () => {
  const iso = "2026-12-17T18:15:39Z";
  const d = new Date(iso);
  const want = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  expect(localDate(iso)).toBe(want);
  expect(localDate("not a date")).toBe("not a date");
});
