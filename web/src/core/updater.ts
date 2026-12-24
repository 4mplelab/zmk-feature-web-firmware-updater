/**
 * The steps of an update over USB, without a screen: the connected half (the central, or a unibody keyboard) is asked
 * to reboot into its bootloader through the app's Studio connection, then written; a split keyboard's other half is
 * then plugged in, asked on its own small serial port, and written. A screen shows `step` and `error`, and calls
 * start (once), retry, pick (from a click: it opens the browser's port chooser) and peripheralPlugged.
 *
 * A firmware that can update itself (feature "self1", plan.self) gets its image over the Studio connection instead:
 * the other half first, through the connected half (no cable change), then the connected half. No port to choose. A
 * half that cannot (its bootloader does not accept it, or an older firmware) falls back to the bootloader.
 */
import { openDfuLine, serialDfu, type DfuProgress } from "./serial-dfu.ts";
import {
  askWindow,
  BOOTLOADER_FILTERS,
  checkImage,
  downloadHalf,
  fetchManifest,
  KEYBOARD_FILTERS,
  newPort,
  openWindow,
  otherSide,
  parseWindowReply,
  portMatches,
  sideName,
  WINDOW_INFO,
  WINDOW_OK,
  windowCommand,
  type ReadyFirmware,
  type Side,
} from "./web-firmware-updater.ts";
import {
  SELF_FEATURE,
  SELF_OTHER,
  SELF_THIS,
  selfCopyMs,
  selfUpdate,
  SelfUpdateError,
  SelfUpdateStopped,
  windowSelfCall,
  type SelfCall,
} from "./self-update.ts";
import { t } from "./text.ts";

export interface UpdatePlan {
  /** The half the app is connected to. */
  central: Side;
  /** Where firmware.json is (sourceFolder of the keyboard's source); null when the files were chosen by hand. */
  folder: string | null;
  /** Chosen by hand (a test build): used instead of downloading. */
  files?: Partial<Record<Side, ReadyFirmware>>;
  /** Erase every half's settings before writing. */
  wipe: boolean;
  /** Where the application area ends: a longer image is refused. */
  appEnd?: number;
  /** The keyboard's product name: a list for another keyboard is refused. */
  product?: string;
  /** Reboot the connected half into the serial bootloader (through Studio, while still connected). */
  rebootCentral: (wipe: boolean) => Promise<void>;
  /**
   * The keyboard can update itself (its features have "self1"): `call` sends to the module's Studio subsystem;
   * `relay` the connected half passes the other half's update on (its info's relay=1). Not used to erase settings.
   */
  self?: { call: SelfCall; relay: boolean };
  /**
   * The demo: the same steps with nothing written (`tag`: the version it pretends to write; `self`: as a self-update
   * version, else as a write-mode version).
   */
  demo?: { tag: string; self?: boolean };
  /**
   * Tests: how long a half copies its image after a self-update (default selfCopyMs; the demo 2 s), and how long a
   * half updated over its own cable is waited for on its port afterwards (default 15 s).
   */
  waits?: { copyMs?: (bytes: number) => number; restartMs?: number };
  /**
   * After the connected half updated itself and came back on USB (`port`: the port it came back on; null in the demo
   * or without Web Serial): connect to it again and read every half's version (by side). Without it, or when it fails,
   * the update is done without reading them.
   */
  verify?: (port: SerialPort | null) => Promise<Partial<Record<Side, string>>>;
}

export type Step =
  | { at: "prepare" }
  | { at: "reboot"; side: Side }
  | { at: "pick"; side: Side; why: "bootloader" | "keyboard" }
  | {
      at: "write";
      side: Side;
      progress: DfuProgress | null;
      /**
       * Self-update (no bootloader): "studio" over the app's connection; "relay" on to the other half through the
       * connected one (no cable); "usb" over the plugged half's own port. Unset: written in the bootloader.
       */
      via?: "studio" | "relay" | "usb";
    }
  /**
   * A half that took its image over itself (self-update) is copying it and restarting: it must keep its power until
   * then (a cut leaves it in its bootloader). `left`: seconds still to wait.
   */
  | { at: "apply"; side: Side; left: number }
  /** The connected half has restarted: connecting to it again to read the versions. */
  | { at: "verify" }
  | { at: "plug"; side: Side }
  | { at: "done" };

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Updater {
  step: Step = { at: "prepare" };
  error = "";
  firmware: Partial<Record<Side, ReadyFirmware>>;
  readonly peripheral: Side | null;
  /** The halves already written, in order. */
  done: Side[] = [];
  /** The halves copying their new image over themselves (self-update): when each is done (Date.now() ms). */
  private applying: Partial<Record<Side, number>> = {};
  /** The port the connected half came back on after updating itself. */
  private backOn: SerialPort | null = null;
  /** Set when the versions could not be read after the update (it is done, they were not checked). */
  unverified = false;
  /** Set when every written half's version was read again after the update, and is the new one. */
  verified = false;
  /** The person chose to plug the other half in (faster than through the connected half): the relay stops. */
  peripheralCable = false;
  private started = false;
  private resume: (() => Promise<void>) | null = null;
  /** The demo shows the first-time device choice once, as the real update does. */
  private demoPicked = false;
  /** The serial ports there just before a half was asked to reboot: its bootloader is the port that appears after. */
  private before: SerialPort[] = [];

  readonly plan: UpdatePlan;
  private readonly changed: () => void;

  constructor(plan: UpdatePlan, changed: () => void) {
    this.plan = plan;
    this.changed = changed;
    this.firmware = { ...plan.files };
    this.peripheral = otherSide(plan.central);
  }

  private set(step: Step) {
    this.step = step;
    this.changed();
    if (step.at === "plug" && !this.plan.demo) this.watchPlug(step.side);
  }

  /**
   * While the other half is awaited: starts it as soon as it is plugged in, when the browser already may use its port
   * (an earlier update). No click: a keyboard that is also the pointing device cannot press 「…をつないだ」 then.
   */
  private watchPlug(side: Side) {
    if (!("serial" in navigator)) return;
    const timer = setInterval(async () => {
      if (this.step.at !== "plug" || this.busy) return clearInterval(timer);
      this.busy = true;
      try {
        for (const port of (await navigator.serial.getPorts()).filter((p) =>
          portMatches(p, KEYBOARD_FILTERS)
        )) {
          const info = parseWindowReply(
            await askWindow(port, WINDOW_INFO).catch(() => "")
          );
          if (
            info?.side === side &&
            (!info.product ||
              !this.plan.product ||
              info.product === this.plan.product)
          ) {
            clearInterval(timer);
            if (this.step.at === "plug") void this.peripheralPlugged(port);
            return;
          }
        }
      } finally {
        this.busy = false;
      }
    }, 1500);
  }
  /** A look for the plugged half is running (its ports are being asked). */
  private busy = false;

  /** Runs one stage; on failure keeps it to try again. */
  private async run(stage: () => Promise<void>) {
    this.error = "";
    this.resume = stage;
    this.changed();
    try {
      await stage();
    } catch (e) {
      this.error = (e as Error).message;
      this.changed();
    }
  }

  private async remember() {
    this.before =
      "serial" in navigator ? await navigator.serial.getPorts() : [];
  }

  private async write(side: Side, port: SerialPort | null) {
    const ready = this.firmware[side];
    if (!ready) throw Error(t`${sideName(side)}用の FW がありません`);
    this.set({ at: "write", side, progress: null });
    if (this.plan.demo || !port) {
      const total = 100;
      this.set({
        at: "write",
        side,
        progress: { phase: "erase", sent: 0, total },
      });
      await pause(900);
      for (let sent = 5; sent <= total; sent += 5) {
        this.set({
          at: "write",
          side,
          progress: { phase: "write", sent, total },
        });
        await pause(120);
      }
      return;
    }
    checkImage(ready.image, side, this.plan.appEnd);
    const line = await openDfuLine(port);
    try {
      await serialDfu(line, ready.image, (progress) =>
        this.set({ at: "write", side, progress })
      );
    } finally {
      await line.close();
    }
  }

  /** The bootloader's port: the one that appeared after the request; else the person picks it (needs a click). */
  private async bootloaderPort(side: Side, picked?: SerialPort) {
    if (this.plan.demo) {
      if (!this.demoPicked) {
        this.set({ at: "pick", side, why: "bootloader" });
        return;
      }
      await this.write(side, null);
    } else {
      // Never a port that was there before the request: that is another half or board already in its bootloader.
      if (picked && this.before.includes(picked))
        throw Error(
          t`選んだのは、書き込みモードにする前からつながっていた機器です。${sideName(side)}を選んでください`
        );
      const port =
        picked ?? (await newPort(BOOTLOADER_FILTERS, 8000, this.before));
      if (!port) {
        this.set({ at: "pick", side, why: "bootloader" });
        return;
      }
      await this.write(side, port);
    }
    this.done.push(side);
    if (
      side === this.plan.central &&
      this.peripheral &&
      !this.done.includes(this.peripheral)
    )
      this.set({ at: "plug", side: this.peripheral });
    else this.set({ at: "done" });
  }

  /** Begin (once: a screen may call it twice, e.g. React's StrictMode while developing). */
  start(): Promise<void> {
    if (this.started) return Promise.resolve();
    this.started = true;
    const { plan } = this;
    return this.run(async () => {
      if (plan.demo) {
        this.set({ at: "prepare" });
        await pause(800);
        const image = { start: 0x26000, data: new Uint8Array() };
        const fw = (side: Side): ReadyFirmware => ({
          tag: plan.demo!.tag,
          side,
          name: "",
          image,
        });
        this.firmware = {
          [plan.central]: fw(plan.central),
          ...(this.peripheral
            ? { [this.peripheral]: fw(this.peripheral) }
            : {}),
        };
        if (plan.demo.self) {
          await this.demoSelf();
          return;
        }
        this.set({ at: "reboot", side: plan.central });
        await pause(1000);
        await this.bootloaderPort(plan.central);
        return;
      }
      const missing =
        !this.firmware[plan.central] ||
        (this.peripheral && !this.firmware[this.peripheral]);
      if (missing) {
        this.set({ at: "prepare" });
        if (!plan.folder) throw Error(t("書き込む FW がありません"));
        const manifest = await fetchManifest(plan.folder, plan.product);
        // Each half's build for its part: the connected half talks to the computer, the other to it.
        this.firmware = {
          [plan.central]: await downloadHalf(
            plan.folder,
            manifest,
            plan.central,
            "central"
          ),
        };
        if (this.peripheral)
          this.firmware[this.peripheral] = await downloadHalf(
            plan.folder,
            manifest,
            this.peripheral,
            "peripheral"
          );
      }
      if (plan.self && !plan.wipe) {
        this.resume = () => this.selfStage();
        await this.selfStage();
        return;
      }
      await this.rebootCentral();
    });
  }

  /** The demo of a self-update: the other half through the connected one (unless the person plugs it in), then this one. */
  private async demoSelf() {
    const { central } = this.plan;
    const peripheral = this.peripheral;
    if (peripheral) await this.demoWrite(peripheral, "relay");
    await this.demoWrite(central, "studio");
    await this.settle();
    this.set(
      peripheral && !this.done.includes(peripheral)
        ? { at: "plug", side: peripheral }
        : { at: "done" }
    );
  }

  /** A pretend self-update of one half; the relay stops when the person chooses the cable. */
  private async demoWrite(side: Side, via: "studio" | "relay" | "usb") {
    const total = 100;
    for (let sent = 0; sent <= total; sent += 2) {
      if (via === "relay" && this.peripheralCable) return;
      this.set({
        at: "write",
        side,
        progress: { phase: "write", sent, total },
        via,
      });
      await pause(via === "relay" ? 160 : 40);
    }
    this.done.push(side);
    this.applying[side] = Date.now() + (this.plan.waits?.copyMs?.(0) ?? 2000);
  }

  /**
   * Waits until every half that took its image over itself has copied it and restarted, showing which one and how long
   * is left ("apply"): before saying the update is done, and before asking to unplug the connected half. A half updated
   * over its own cable (`cable`) must also come back on it: else it is in its bootloader (its power was cut).
   */
  private async settle(cable?: Side) {
    for (;;) {
      const now = Date.now();
      // The connected half first (its cable is the one to keep in), then the one that takes longest.
      const waiting = (Object.entries(this.applying) as [Side, number][])
        .filter(([, until]) => until > now)
        .sort(
          (a, b) =>
            Number(b[0] === this.plan.central) -
              Number(a[0] === this.plan.central) || b[1] - a[1]
        )[0];
      if (!waiting) break;
      const [side, until] = waiting;
      this.set({ at: "apply", side, left: Math.ceil((until - now) / 1000) });
      await pause(Math.min(1000, until - now));
    }
    if (!cable || this.plan.demo) return;
    // It restarted: its port is there again and answers (the browser may use it still, the same device).
    const end = Date.now() + (this.plan.waits?.restartMs ?? 15000);
    for (; Date.now() < end; await pause(500)) {
      for (const p of (await navigator.serial.getPorts()).filter((q) =>
        portMatches(q, KEYBOARD_FILTERS)
      )) {
        const info = parseWindowReply(
          await askWindow(p, WINDOW_INFO).catch(() => "")
        );
        if (info?.side === cable) return;
      }
    }
    throw Error(
      t`${sideName(cable)}が起動しませんでした。${sideName(cable)}が書き込みモード（USB のドライブ）になっていたら、そのドライブに${sideName(cable)}用の .uf2 をコピーすると戻せます。`
    );
  }

  /** The connected half into its bootloader, then written there. */
  private async rebootCentral() {
    const { plan } = this;
    this.set({ at: "reboot", side: plan.central });
    await this.remember();
    await plan.rebootCentral(plan.wipe);
    // From here a retry looks for the bootloader again: the central has left Studio already.
    this.resume = () => this.bootloaderPort(plan.central);
    await this.bootloaderPort(plan.central);
  }

  /** Each half not yet written updates itself: the other half first (the connected one restarts last). */
  private async selfStage() {
    const { plan } = this;
    const self = plan.self!;
    const peripheral = this.peripheral;
    if (
      peripheral &&
      self.relay &&
      !this.peripheralCable &&
      !this.done.includes(peripheral)
    ) {
      // A half that cannot, or that the person plugs in instead, is updated over its own cable afterwards (the
      // "plug" step).
      await this.selfWrite(peripheral, SELF_OTHER).catch((e) => {
        if (!(e instanceof SelfUpdateError || e instanceof SelfUpdateStopped))
          throw e;
      });
    }
    if (!this.done.includes(plan.central)) {
      await this.remember();
      try {
        await this.selfWrite(plan.central, SELF_THIS);
      } catch (e) {
        if (!(e instanceof SelfUpdateError)) throw e;
        await this.rebootCentral();
        return;
      }
      // The connected half is copying now: not unplugged (the "plug" step asks for that) until it has restarted.
      if (!(await this.centralBack())) return;
    }
    await this.settle();
    const plug = peripheral && !this.done.includes(peripheral);
    if (!plug) await this.verifyVersions();
    this.set(plug ? { at: "plug", side: peripheral } : { at: "done" });
  }

  /**
   * The connected half after it took its image: shown as copying until its USB port comes back. Back as the keyboard:
   * true. In its bootloader instead (its power was cut while copying): written there, and false (that wrote it and
   * set the next step). Neither: an error; 「もう一度」 looks for its bootloader.
   */
  private async centralBack(): Promise<boolean> {
    const side = this.plan.central;
    if (this.plan.demo || !("serial" in navigator)) {
      await this.settle();
      return true;
    }
    const until = this.applying[side] ?? 0;
    const end = until + (this.plan.waits?.restartMs ?? 15000);
    let boot: SerialPort | null = null;
    // Its port goes when it restarts. A port that comes back is a new one; one the browser keeps counts once it went.
    let gone = false;
    for (;;) {
      const now = Date.now();
      const ports = await navigator.serial.getPorts();
      if (
        this.before.some(
          (p) => portMatches(p, KEYBOARD_FILTERS) && !ports.includes(p)
        )
      )
        gone = true;
      const fresh = ports.filter((p) => !this.before.includes(p));
      const keyboards = ports.filter(
        (p) => portMatches(p, KEYBOARD_FILTERS) && (gone || fresh.includes(p))
      );
      if (await this.isCentral(keyboards)) {
        delete this.applying[side];
        return true;
      }
      boot = fresh.find((p) => portMatches(p, BOOTLOADER_FILTERS)) ?? null;
      if (boot || now >= end) break;
      this.set({
        at: "apply",
        side,
        left: Math.max(1, Math.ceil((until - now) / 1000)),
      });
      await pause(500);
    }
    delete this.applying[side];
    this.done = this.done.filter((s) => s !== side);
    this.resume = () => this.bootloaderPort(side);
    if (!boot)
      throw Error(
        t`${sideName(side)}が起動しませんでした。${sideName(side)}が書き込みモードになっていたら、「もう一度」を押すと書き直します（.uf2 をコピーしても戻せます）。`
      );
    await this.bootloaderPort(side, boot);
    return false;
  }

  /** One of these new keyboard ports is the connected half (the other half answers "zfu1 info" with its side). */
  private async isCentral(ports: SerialPort[]): Promise<boolean> {
    for (const p of ports) {
      const info = parseWindowReply(
        await askWindow(p, WINDOW_INFO).catch(() => "")
      );
      if (!info || info.side === this.plan.central) {
        this.backOn = p;
        return true;
      }
    }
    return false;
  }

  /** After a self-update: the halves' versions, read again over a new connection (when the screen can). */
  private async verifyVersions() {
    const { verify } = this.plan;
    if (!verify || this.plan.demo) return;
    this.set({ at: "verify" });
    let read: Partial<Record<Side, string>>;
    try {
      read = await verify(this.backOn);
    } catch {
      this.unverified = true;
      return;
    }
    // Only against the published list's version: a file chosen by hand may be named otherwise.
    if (!this.plan.folder) return;
    for (const side of this.done) {
      const want = this.firmware[side]?.tag;
      const got = read[side];
      if (got === undefined) this.unverified = true;
      else if (want && got !== want) {
        // 「もう一度」 sends that half again.
        this.done = this.done.filter((s) => s !== side);
        this.resume = () => this.selfStage();
        throw Error(
          t`${sideName(side)}の版が ${got} のままです（${want} になっていません）。「もう一度」を押すと、はじめから送り直します。`
        );
      }
    }
    this.verified = !this.unverified;
  }

  /**
   * One half over the Studio connection. A SelfUpdateError: the half cannot update itself (nothing was changed); any
   * other error stops the update (「もう一度」 sends it again from the start).
   */
  private async selfWrite(
    side: Side,
    target: number,
    call: SelfCall = this.plan.self!.call,
    via: "studio" | "relay" | "usb" = target === SELF_OTHER ? "relay" : "studio"
  ) {
    const ready = this.firmware[side];
    if (!ready) throw Error(t`${sideName(side)}用の FW がありません`);
    checkImage(ready.image, side, this.plan.appEnd);
    const show = (sent: number, total: number) =>
      this.set({
        at: "write",
        side,
        progress: { phase: "write", sent, total },
        via,
      });
    show(0, ready.image.data.length);
    try {
      await selfUpdate(
        call,
        target,
        ready.image,
        show,
        () => via === "relay" && this.peripheralCable
      );
    } catch (e) {
      if (!(e instanceof SelfUpdateError)) throw e;
      if (e.locked && via !== "usb")
        throw Error(
          t(
            "Studio のロックがかかりました。キーボードで解除のキーを押してから、「もう一度」を押してください。"
          )
        );
      if (e.atStart) throw e;
      throw Error(
        t`${sideName(side)}への書き込みが途中で止まりました（${e.code}）。前の FW のまま動いています。「もう一度」を押すと、はじめから送り直します。`
      );
    }
    this.done.push(side);
    this.applying[side] =
      Date.now() +
      (this.plan.waits?.copyMs ?? selfCopyMs)(ready.image.data.length);
  }

  /**
   * The other half over its own USB cable instead of through the connected one (faster): the relay stops before its
   * next piece, the connected half is updated, then the other half is asked for (the "plug" step).
   */
  usePeripheralCable(): void {
    this.peripheralCable = true;
    this.changed();
  }

  /** Try the failed stage again. */
  retry(): Promise<void> {
    return this.resume ? this.run(this.resume) : this.start();
  }

  /** The other half, plugged in now: find its small serial port (asking "zfu1 info"), then reboot it with that reply's nonce. */
  peripheralPlugged(picked?: SerialPort): Promise<void> {
    const side = this.peripheral;
    if (!side) return Promise.resolve();
    return this.run(async () => {
      if (this.plan.demo) {
        if (this.plan.demo.self) {
          await this.demoWrite(side, "usb");
          await this.settle();
          this.set({ at: "done" });
          return;
        }
        this.set({ at: "reboot", side });
        await pause(1000);
        await this.bootloaderPort(side);
        return;
      }
      const candidates = picked
        ? [picked]
        : (await navigator.serial.getPorts()).filter((p) =>
            portMatches(p, KEYBOARD_FILTERS)
          );
      let found: SerialPort | null = null,
        wrongSide = false,
        otherProduct = "";
      for (const port of candidates) {
        const info = parseWindowReply(
          await askWindow(port, WINDOW_INFO).catch(() => "")
        );
        // A half of another keyboard (its product differs; an older firmware does not say it).
        if (
          info?.product &&
          this.plan.product &&
          info.product !== this.plan.product
        ) {
          otherProduct = info.product;
          continue;
        }
        if (info?.side === side) {
          found = port;
          break;
        }
        if (info) wrongSide = true;
      }
      if (!found) {
        if (picked)
          throw Error(
            otherProduct
              ? t`選んだのは別のキーボード（${otherProduct}）でした。このキーボードの${sideName(side)}をつないで選んでください`
              : wrongSide
                ? t`選んだのは${sideName(this.plan.central)}でした。${sideName(side)}をつないで選んでください`
                : t`${sideName(side)}から応答がありません。この FW は USB での更新に対応していないかもしれません`
          );
        this.set({ at: "pick", side, why: "keyboard" });
        return;
      }
      // A firmware that updates itself takes the image over this same port: no bootloader, no other port to pick.
      if (!this.plan.wipe && (await this.selfOverCable(side, found))) return;
      this.set({ at: "reboot", side });
      // A fresh nonce right before the command (it lasts 10 s), and the ports as they are before the reboot.
      const info = parseWindowReply(await askWindow(found, WINDOW_INFO));
      if (!info)
        throw Error(
          t`${sideName(side)}から応答がありません。この FW は USB での更新に対応していないかもしれません`
        );
      await this.remember();
      const reply = await askWindow(
        found,
        windowCommand(this.plan.wipe ? "wipe" : "boot", info.nonce)
      );
      if (reply !== WINDOW_OK)
        throw Error(t`${sideName(side)}が書き込みモードに入れませんでした`);
      this.resume = () => this.bootloaderPort(side);
      await this.bootloaderPort(side);
    });
  }

  /**
   * The plugged half updates itself over its port, when its firmware can ("self1" in its info). False: it cannot (its
   * firmware, or it refused at the start), so the bootloader is used.
   */
  private async selfOverCable(side: Side, port: SerialPort): Promise<boolean> {
    const info = parseWindowReply(
      await askWindow(port, WINDOW_INFO).catch(() => "")
    );
    if (!info?.features?.includes(SELF_FEATURE)) return false;
    const window = await openWindow(port);
    try {
      await this.selfWrite(side, SELF_THIS, windowSelfCall(window), "usb");
    } catch (e) {
      if (e instanceof SelfUpdateError && e.atStart) return false;
      throw e;
    } finally {
      await window.close();
    }
    await this.settle(side);
    this.set({ at: "done" });
    return true;
  }

  /** The person picks the port the browser may use (the step says which); call from a click. */
  pick(): Promise<void> {
    const s = this.step;
    if (s.at !== "pick") return Promise.resolve();
    return this.run(async () => {
      if (this.plan.demo) {
        this.demoPicked = true;
        await this.bootloaderPort(s.side);
        return;
      }
      const port = await navigator.serial.requestPort({
        filters: s.why === "bootloader" ? BOOTLOADER_FILTERS : KEYBOARD_FILTERS,
      });
      if (s.why === "bootloader") await this.bootloaderPort(s.side, port);
      else await this.peripheralPlugged(port);
    });
  }
}
