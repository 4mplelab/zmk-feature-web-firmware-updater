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
import {
  crc32,
  selfUpdate,
  windowSelfCall,
  type SelfCall,
} from "../src/core/self-update";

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

  test("as a self-update version: the other half through the connected one, then it; no port to pick", async () => {
    const vias: string[] = [];
    const u = new Updater(
      {
        central: "right",
        folder: null,
        wipe: false,
        rebootCentral: async () => {},
        demo: { tag: "v9", self: true },
        waits: { copyMs: () => 50 },
      },
      () => {
        const s = u.step;
        const v =
          s.at === "write"
            ? `${s.side}:${s.via}`
            : s.at === "apply"
              ? `apply:${s.side}`
              : s.at;
        if (vias[vias.length - 1] !== v) vias.push(v);
      }
    );
    await u.start();
    expect(vias).toEqual([
      "prepare",
      "left:relay",
      "right:studio",
      "apply:right",
      "done",
    ]);
  });

  test("as a self-update version, the other half by cable: plug, then over its port", async () => {
    const u: Updater = new Updater(
      {
        central: "right",
        folder: null,
        wipe: false,
        rebootCentral: async () => {},
        demo: { tag: "v9", self: true },
        waits: { copyMs: () => 50 },
      },
      () => {
        if (
          u.step.at === "write" &&
          u.step.via === "relay" &&
          !u.peripheralCable
        )
          u.usePeripheralCable();
      }
    );
    await u.start();
    expect(u.step).toEqual({ at: "plug", side: "left" });
    await u.peripheralPlugged();
    expect(u.step.at).toBe("done");
    expect(u.done).toEqual(["right", "left"]);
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

describe("self-update (no bootloader)", () => {
  /** A keyboard's halves as the firmware answers (src/self_update.c): `refuse` a half's BEGIN, `failAt` one DATA offset once. */
  const keyboard = (opts: { refuse?: number[]; failAt?: number } = {}) => {
    const halves = [0, 1].map(() => ({
      size: 0,
      crc: 0,
      got: [] as number[],
      applied: false,
    }));
    const ops: string[] = [];
    let failAt = opts.failAt;
    const call: SelfCall = async (p) => {
      const dv = new DataView(p.buffer, p.byteOffset, p.length);
      const [op, target] = [p[0], p[1]];
      const a = dv.getUint32(2, true),
        b = dv.getUint32(6, true);
      const h = halves[target];
      let err = 0;
      if (op === 1) {
        if (opts.refuse?.includes(target)) err = -134;
        else if (dv.getUint32(10, true) !== 0x27000) err = -14;
        else Object.assign(h, { size: a, crc: b, got: [] });
      } else if (op === 2) {
        const piece = p.subarray(10);
        if (a === failAt) {
          failAt = undefined;
          err = -28; // the keyboard could not write it (not a lost answer: not sent again)
        } else if (a + piece.length <= h.got.length) {
          // already here (sent again): as the firmware, taken without writing it twice
        } else if (a !== h.got.length) err = -22;
        else h.got.push(...piece);
      } else if (op === 3 || op === 4) {
        err =
          h.got.length === h.size && crc32(Uint8Array.from(h.got)) === h.crc
            ? 0
            : -77;
        if (op === 4 && !err) h.applied = true;
      }
      ops.push(`${target}:${op}${err ? `!${err}` : ""}`);
      const out = new Uint8Array(5);
      out[0] = op;
      new DataView(out.buffer).setInt32(1, err, true);
      return out;
    };
    return { halves, ops, call };
  };
  const image = (n: number, seed: number) => ({
    start: 0x27000,
    data: Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff),
  });
  /**
   * The computer's serial ports, with the connected half's: it goes when that half restarts (after it took its copy)
   * and comes back `after` ms later as a new port: the keyboard, its bootloader (its power was cut), or nothing.
   * `extra`: other ports (the other half plugged in).
   */
  const usb = {
    comesBack: "keyboard" as "keyboard" | "bootloader" | "nothing",
    after: 50,
    extra: [] as SerialPort[],
    ports: [] as SerialPort[],
    restarts: 0,
    /** The browser gives the same port object back when it comes back (else a new one). */
    same: false,
  };
  // No small serial port on the connected half: opening it to ask "zfu1 info" gets no answer.
  const centralPort = () =>
    ({
      getInfo: () => ({ usbVendorId: 0x1d50, usbProductId: 0x615e }),
      open: async () => {
        throw Error("no window");
      },
    }) as unknown as SerialPort;
  const bootPort = () =>
    ({
      getInfo: () => ({ usbVendorId: 0x2886, usbProductId: 0x45 }),
      open: async () => {
        throw Error("the bootloader (not written in these tests)");
      },
    }) as unknown as SerialPort;
  beforeEach(() => {
    Object.assign(usb, {
      comesBack: "keyboard",
      after: 50,
      extra: [],
      ports: [centralPort()],
      restarts: 0,
      same: false,
    });
    Object.defineProperty(navigator, "serial", {
      value: { getPorts: async () => [...usb.ports, ...usb.extra] },
      configurable: true,
    });
  });
  /** The connected half takes its copy (APPLY to this half, accepted): it restarts. */
  const restarting =
    (call: SelfCall): SelfCall =>
    async (p, ms) => {
      let out: Uint8Array | null = null;
      try {
        out = await call(p, ms);
        return out;
      } finally {
        // Accepted (or taken with its answer lost): an answer with an error leaves it running.
        const refused = out && new DataView(out.buffer).getInt32(1, true) !== 0;
        if (p[0] === 4 && p[1] === 0 && !refused) restart();
      }
    };
  const restart = () => {
    usb.restarts++;
    const was = usb.ports[0];
    usb.ports = [];
    setTimeout(() => {
      usb.ports =
        usb.comesBack === "keyboard"
          ? [usb.same ? was : centralPort()]
          : usb.comesBack === "bootloader"
            ? [bootPort()]
            : [];
    }, usb.after);
  };
  const plan = (
    call: SelfCall,
    rebootCentral = async () => {},
    copyMs = 0
  ) => ({
    waits: { copyMs: () => copyMs, restartMs: 600 },
    central: "right" as const,
    folder: null,
    wipe: false,
    files: {
      right: {
        tag: "v9",
        side: "right" as const,
        name: "",
        image: image(1000, 1),
      },
      left: {
        tag: "v9",
        side: "left" as const,
        name: "",
        image: image(700, 2),
      },
    },
    self: { call: restarting(call), relay: true },
    rebootCentral,
  });

  test("the other half first (through the connected one), then the connected half; no port", async () => {
    const kb = keyboard();
    const vias: string[] = [];
    const u = new Updater(plan(kb.call), () => {
      if (
        u.step.at === "write" &&
        vias[vias.length - 1] !== `${u.step.side}:${u.step.via}`
      )
        vias.push(`${u.step.side}:${u.step.via}`);
    });
    await u.start();
    expect(u.error).toBe("");
    expect(u.step.at).toBe("done");
    expect(vias).toEqual(["left:relay", "right:studio"]);
    expect(u.done).toEqual(["left", "right"]);
    expect(kb.halves.map((h) => h.applied)).toEqual([true, true]);
  });

  test("a half that cannot: the other half over its cable afterwards", async () => {
    const kb = keyboard({ refuse: [1] });
    const u = new Updater(plan(kb.call), () => {});
    await u.start();
    expect(u.step).toEqual({ at: "plug", side: "left" });
    expect(kb.halves[0].applied).toBe(true);
  });

  test("the connected half cannot: its bootloader instead", async () => {
    const kb = keyboard({ refuse: [0] });
    const reboot = jest.fn(async () => {});
    const u = new Updater(plan(kb.call, reboot), () => {});
    await u.start();
    expect(kb.halves[1].applied).toBe(true);
    expect(reboot).toHaveBeenCalledWith(false);
  });

  test("a failed piece stops it; again sends that half from the start, not the finished one", async () => {
    const kb = keyboard({ failAt: 192 * 2 });
    const u = new Updater(plan(kb.call), () => {});
    await u.start();
    expect(u.error).toMatch(/途中で止まりました/);
    expect(kb.halves[1].applied).toBe(false);
    await u.retry();
    expect(u.error).toBe("");
    expect(u.step.at).toBe("done");
    expect(kb.halves.map((h) => h.applied)).toEqual([true, true]);
  });

  test("a lost answer or a relay timeout is sent again; the piece is not written twice", async () => {
    const kb = keyboard();
    let n = 0;
    const flaky: SelfCall = async (p, ms) => {
      n++;
      if (n === 5) throw Error("no answer in 15000 ms"); // lost before the keyboard got it
      if (n === 9) {
        await kb.call(p, ms); // the keyboard took it, its answer was lost
        throw Error("no answer in 15000 ms");
      }
      if (n === 12) {
        const out = new Uint8Array(5);
        out[0] = p[0];
        new DataView(out.buffer).setInt32(1, -116, true); // the other half did not answer in time
        return out;
      }
      return kb.call(p, ms);
    };
    const u = new Updater(plan(flaky), () => {});
    await u.start();
    expect(u.error).toBe("");
    expect(u.step.at).toBe("done");
    expect(kb.halves.map((h) => h.applied)).toEqual([true, true]);
  });

  test("the connected half's last step lost on the way: sent again", async () => {
    const kb = keyboard();
    let lostOnce = false;
    const drop: SelfCall = async (p, ms) => {
      if (p[0] === 4 && p[1] === 0 && !lostOnce) {
        lostOnce = true;
        throw Error("no answer in 8000 ms");
      }
      return kb.call(p, ms);
    };
    const u = new Updater(plan(drop), () => {});
    await u.start();
    expect(u.step.at).toBe("done");
    expect(kb.halves[0].applied).toBe(true);
  });

  test("no answer to the connected half's last step: it is restarting, so it is done", async () => {
    const kb = keyboard();
    const quiet: SelfCall = async (p, ms) => {
      const out = await kb.call(p, ms);
      if (p[0] === 4 && p[1] === 0) throw Error("the connection closed");
      return out;
    };
    const u = new Updater(plan(quiet), () => {});
    await u.start();
    expect(u.step.at).toBe("done");
  });

  test("an answer that never comes stops it after a few tries", async () => {
    const kb = keyboard();
    const dead: SelfCall = async (p, ms) => {
      if (
        p[0] === 2 &&
        new DataView(p.buffer, p.byteOffset).getUint32(2, true) === 192
      )
        throw Error("no answer in 15000 ms");
      return kb.call(p, ms);
    };
    const u = new Updater(plan(dead), () => {});
    await u.start();
    expect(u.error).toMatch(/no answer/);
    expect(kb.halves[1].applied).toBe(false);
  });

  test("the other half over its cable instead: the relay stops, the connected half is done, then plug", async () => {
    const kb = keyboard();
    let u: Updater | null = null;
    let pieces = 0;
    const watch: SelfCall = async (p, ms) => {
      if (p[0] === 2 && p[1] === 1 && ++pieces === 3) u!.usePeripheralCable();
      return kb.call(p, ms);
    };
    u = new Updater(plan(watch), () => {});
    await u.start();
    expect(u.error).toBe("");
    expect(u.step).toEqual({ at: "plug", side: "left" });
    expect(kb.halves[1].applied).toBe(false);
    expect(kb.halves[0].applied).toBe(true);
    expect(pieces).toBe(3);
  });

  test("over a half's own port: the window's lines, the copy with a fresh nonce", async () => {
    const kb = keyboard();
    const lines: string[] = [];
    const window = {
      async ask(line: string) {
        lines.push(line.split(" ").slice(0, 3).join(" "));
        if (line === "zfu1 info")
          return "zfu1 info side=left;version=v9;compat=1;nonce=1a2b3c4d";
        const [, , what, ...args] = line.split(" ");
        const p = new Uint8Array(10 + 192);
        const dv = new DataView(p.buffer);
        p[0] = { begin: 1, data: 2, check: 3, apply: 4 }[what]!;
        let n = 10;
        if (what === "begin") {
          dv.setUint32(2, parseInt(args[0], 16), true);
          dv.setUint32(6, parseInt(args[1], 16), true);
          dv.setUint32(10, parseInt(args[2], 16), true);
          n = 14;
        } else if (what === "data") {
          dv.setUint32(2, parseInt(args[0], 16), true);
          const bytes = Uint8Array.from(atob(args[1]), (c) => c.charCodeAt(0));
          p.set(bytes, 10);
          n = 10 + bytes.length;
        } else if (what === "apply" && args[0] !== "1a2b3c4d")
          return "zfu1 self -13";
        const answer = await kb.call(p.subarray(0, n), 1000);
        return `zfu1 self ${new DataView(answer!.buffer).getInt32(1, true)}`;
      },
    };
    await selfUpdate(windowSelfCall(window), 0, image(500, 3), () => {});
    expect(kb.halves[0].applied).toBe(true);
    expect(lines[0]).toBe("zfu1 self begin");
    expect(lines.slice(-2)).toEqual(["zfu1 info", "zfu1 self apply"]);
  });

  test("after the connected half takes the copy: shown as copying until its port is back, then done", async () => {
    const kb = keyboard();
    usb.after = 1300;
    const seen: string[] = [];
    // the right half's estimate is 3 s (its image is 1000 bytes), the other half's is over
    const p = plan(kb.call);
    p.waits.copyMs = (n: number) => (n === 1000 ? 3000 : 0);
    const u = new Updater(p, () => {
      const s = u.step;
      const v = s.at === "apply" ? `apply:${s.side}` : s.at;
      if (seen[seen.length - 1] !== v) seen.push(v);
    });
    const t0 = Date.now();
    await u.start();
    expect(u.error).toBe("");
    expect(seen.slice(-2)).toEqual(["apply:right", "done"]);
    // done when it was back (1.3 s), not when the estimate (3 s) ran out
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1300);
    expect(Date.now() - t0).toBeLessThan(2900);
  });

  test("its port back as the same port object (once it went): done too", async () => {
    usb.same = true;
    usb.after = 300;
    const u = new Updater(plan(keyboard().call), () => {});
    await u.start();
    expect(u.error).toBe("");
    expect(u.step.at).toBe("done");
  });

  test("its port back as its bootloader (its power was cut while copying): written there instead", async () => {
    const kb = keyboard();
    usb.comesBack = "bootloader";
    const seen: string[] = [];
    const u = new Updater(plan(kb.call), () => {
      const s = u.step;
      const v =
        s.at === "write" ? `write:${s.side}:${s.via ?? "bootloader"}` : s.at;
      if (seen[seen.length - 1] !== v) seen.push(v);
    });
    await u.start();
    expect(seen).toContain("apply");
    expect(seen[seen.length - 1]).toBe("write:right:bootloader");
    expect(u.done).not.toContain("right");
    expect(u.error).toMatch(/bootloader/); // this test's port cannot be opened
  });

  test("nothing back: said so, and 「もう一度」 looks for its bootloader", async () => {
    const kb = keyboard();
    usb.comesBack = "nothing";
    const u = new Updater(plan(kb.call), () => {});
    await u.start();
    expect(u.error).toMatch(
      /右手が起動しませんでした。.*「もう一度」を押すと書き直します/
    );
    expect(u.done).toEqual(["left"]);
    usb.ports = [bootPort()];
    await u.retry();
    expect(u.step).toMatchObject({ at: "write", side: "right" });
  });

  test("the other half plugged in too: its restart is not taken for the connected half's", async () => {
    const kb = keyboard();
    const left = halfPort(keyboard());
    usb.after = 800;
    // only the connected half waits (its image is 1000 bytes): the other half's estimate is over at once
    const p = plan(kb.call);
    p.waits.copyMs = (n: number) => (n === 1000 ? 2000 : 0);
    const u = new Updater(p, () => {
      // the other half's port appears (as new) while the connected half is copying
      if (u.step.at === "apply" && !usb.extra.length) usb.extra = [left];
    });
    const t0 = Date.now();
    await u.start();
    expect(u.step.at).toBe("done");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(800);
  });

  test("the versions are read again after the connected half is back", async () => {
    let given: SerialPort | null = null;
    const versioned = (
      read: () => Promise<Partial<Record<"left" | "right", string>>>
    ) => ({
      ...plan(keyboard().call),
      folder: "https://example.com/fw/",
      verify: (port: SerialPort | null) => {
        given = port;
        return read();
      },
    });
    let u = new Updater(
      versioned(async () => ({ left: "v9", right: "v9" })),
      () => {}
    );
    await u.start();
    expect(u.error).toBe("");
    expect(u.step.at).toBe("done");
    expect(u.unverified).toBe(false);
    expect(u.verified).toBe(true);
    expect(given).toBe(usb.ports[0]); // the port it came back on

    usb.ports = [centralPort()];
    u = new Updater(
      versioned(async () => ({ left: "v9", right: "v8" })),
      () => {}
    );
    await u.start();
    expect(u.error).toMatch(/右手の版が v8 のままです/);
    expect(u.done).toEqual(["left"]); // 「もう一度」 sends the right half again

    usb.ports = [centralPort()];
    u = new Updater(
      versioned(async () => {
        throw Error("locked");
      }),
      () => {}
    );
    await u.start();
    expect(u.error).toBe("");
    expect(u.step.at).toBe("done");
    expect(u.unverified).toBe(true);
    expect(u.verified).toBe(false);
  });

  test("the other half cannot: the cable change is asked for only after the connected half has restarted", async () => {
    const kb = keyboard({ refuse: [1] });
    const seen: string[] = [];
    const u = new Updater(plan(kb.call, undefined, 300), () => {
      if (seen[seen.length - 1] !== u.step.at) seen.push(u.step.at);
    });
    await u.start();
    expect(seen.slice(-2)).toEqual(["apply", "plug"]);
  });

  /** A half's small serial port that answers "zfu1 info" and "zfu1 self …" as the firmware does. */
  const halfPort = (kb: ReturnType<typeof keyboard>, side = "left") => {
    const replies: string[] = [];
    let wake: (() => void) | null = null;
    const answer = async (line: string) => {
      if (line === "zfu1 info")
        return `zfu1 info side=${side};version=v9;compat=1;product=LisM;features=zfu1,self1;nonce=1a2b3c4d`;
      const [, , what, ...args] = line.split(" ");
      const p = new Uint8Array(10 + 192);
      const dv = new DataView(p.buffer);
      p[0] = { begin: 1, data: 2, check: 3, apply: 4 }[what]!;
      let n = 10;
      if (what === "begin") {
        dv.setUint32(2, parseInt(args[0], 16), true);
        dv.setUint32(6, parseInt(args[1], 16), true);
        dv.setUint32(10, parseInt(args[2], 16), true);
        n = 14;
      } else if (what === "data") {
        dv.setUint32(2, parseInt(args[0], 16), true);
        const bytes = Uint8Array.from(atob(args[1]), (c) => c.charCodeAt(0));
        p.set(bytes, 10);
        n = 10 + bytes.length;
      }
      const out = await kb.call(p.subarray(0, n), 1000);
      return `zfu1 self ${new DataView(out!.buffer).getInt32(1, true)}`;
    };
    return {
      getInfo: () => ({ usbVendorId: 0x1d50, usbProductId: 0x615e }),
      open: async () => {},
      close: async () => {},
      setSignals: async () => {},
      writable: {
        getWriter: () => ({
          write: async (b: Uint8Array) => {
            replies.push(
              (await answer(new TextDecoder().decode(b).trim())) + "\n"
            );
            wake?.();
          },
          releaseLock: () => {},
        }),
      },
      readable: {
        getReader: () => ({
          read: async () => {
            while (!replies.length) await new Promise<void>((r) => (wake = r));
            return {
              done: false,
              value: new TextEncoder().encode(replies.shift()!),
            };
          },
          cancel: async () => {},
          releaseLock: () => {},
        }),
      },
    } as unknown as SerialPort;
  };

  test("over the other half's own cable: done once it is back on its port; not back, the .uf2 way out is shown", async () => {
    for (const comesBack of [true, false]) {
      usb.ports = [centralPort()];
      usb.extra = [];
      const kb = keyboard({ refuse: [1] });
      const leftKb = keyboard();
      const port = halfPort(leftKb);
      // the connected half stays plugged in: its port answers, but it is not the left
      const rightPort = halfPort(keyboard(), "right");
      const seen: string[] = [];
      const u: Updater = new Updater(
        { ...plan(kb.call, undefined, 300), product: "LisM" },
        () => {
          if (seen[seen.length - 1] !== u.step.at) seen.push(u.step.at);
          // the half restarts after taking the copy: its port goes away, and comes back when it has started
          if (u.step.at === "apply" && u.step.side === "left")
            usb.extra = comesBack ? [port] : [rightPort];
        }
      );
      await u.start();
      expect(u.step).toEqual({ at: "plug", side: "left" });
      usb.extra = [port];
      await u.peripheralPlugged();
      expect(leftKb.halves[0].applied).toBe(true);
      expect(seen[seen.length - 1]).toBe(comesBack ? "done" : "apply");
      if (comesBack) {
        expect(u.error).toBe("");
        expect(u.step.at).toBe("done");
      } else {
        expect(u.error).toMatch(
          /左手が起動しませんでした。.*\.uf2 をコピーすると戻せます/
        );
        expect(u.step.at).toBe("apply");
      }
    }
  });

  test("an image built for another address is refused at the start", async () => {
    const kb = keyboard();
    await expect(
      selfUpdate(
        kb.call,
        0,
        { start: 0x26000, data: new Uint8Array(8) },
        () => {}
      )
    ).rejects.toMatchObject({ atStart: true, code: -14 });
  });
});
