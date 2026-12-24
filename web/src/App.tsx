import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import "./App.css";
import {
  ZMKAppContext,
  ZMKConnection,
  connectSerial,
  isWebSerialSupported,
  useStudioLockState,
} from "@cormoran/zmk-studio-react-hook";
import { t, getLang, setLang, type Lang } from "./i18n";
import {
  checkImage,
  compareHalves,
  fetchManifest,
  imageHalf,
  imageOf,
  readKeyboard,
  requestBootloader,
  sideName,
  sourceFolder,
  SOURCE_LOCAL,
  type FirmwareManifest,
  type HalfInfo,
  type KeyboardFw,
  type ReadyFirmware,
  type Side,
  isMac,
  upToDate,
  localDate,
} from "./core/web-firmware-updater";
import { SOFTDEVICE_NAME } from "./core/serial-dfu";
import { Updater, type UpdatePlan } from "./core/updater";
import { SELF_FEATURE } from "./core/self-update";
import { useFwSettings } from "./useFwSettings";
import { readVersionsOverUsb } from "./verify";
import { halvesOf, readLayout, type LayoutKey } from "./layout";

type Halves = Partial<Record<Side, LayoutKey[]>>;
/** The keyboard's own layout, split into halves, once read (Studio unlocked); null: the plain pictures. */
const LayoutContext = createContext<{
  layout: Halves | null;
  setLayout: (h: Halves | null) => void;
}>({ layout: null, setLayout: () => {} });

type Theme = "os" | "light" | "dark";
function savedTheme(): Theme {
  try {
    const v = localStorage.getItem("web-firmware-updater:theme");
    return v === "light" || v === "dark" ? v : "os";
  } catch {
    return "os";
  }
}

export const GITHUB_REPO = "4mplelab/zmk-feature-web-firmware-updater";

/** The update source to use instead of the keyboard's: ?repo=owner/repo or ?url=https://… */
function sourceOverride(): string | null {
  const q = new URLSearchParams(location.search);
  const repo = q.get("repo"),
    url = q.get("url");
  return repo ? `gh:${repo}` : url ? `url:${url}` : null;
}

const DEMO: KeyboardFw = {
  halves: [
    { side: "right", version: "v1.0.0", compat: 1, source: 0 },
    { side: "left", version: "v0.9.0", compat: 1, source: 1 },
  ],
  central: {
    side: "right",
    version: "v1.0.0",
    compat: 1,
    source: 0,
    relay: true,
  },
  // As a self-update version (the newest way); the demo shows its steps.
  features: ["zfu1", "self1"],
  product: "demo",
  bootloader: "adafruit-nrf52",
  source: "gh:4mplelab/demo",
};

const DEMO_MANIFEST: FirmwareManifest = {
  product: "demo",
  tag: "v1.1.0",
  published: "2026-12-17",
  files: [],
};

export default function App() {
  const [, rerender] = useReducer((x) => x + 1, 0);
  const [demo, setDemo] = useState(false);
  const [plan, setPlan] = useState<UpdatePlan | null>(null);
  // The first one stays until it is closed: the button behind it keeps the focus, and pressing it again would put
  // another plan under the open screen, which then shows nothing of the update that is running.
  const openPlan = (next: UpdatePlan) => setPlan((open) => open ?? next);
  const [layout, setLayout] = useState<Halves | null>(null);
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    // Light / dark: the OS's, unless chosen (index.css reads data-theme).
    if (theme === "os") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("web-firmware-updater:theme", theme);
    } catch {
      /* no storage */
    }
  }, [theme]);
  const lang = getLang();
  const switchLang = (next: Lang) => {
    setLang(next);
    rerender();
  };
  return (
    <LayoutContext.Provider value={{ layout, setLayout }}>
      <div className="page">
        <header className="top">
          <div>
            <p className="eyebrow">ZMK Web Firmware Updater</p>
            <h1>{t("FW を最新にする")}</h1>
            <p className="lead">
              {t(
                "ブラウザで「最新にする」を押すだけ。ダウンロードもファイルのコピーも要りません。"
              )}
            </p>
          </div>
          <div className="row">
            <ThemeButton theme={theme} onTheme={setTheme} />
            <div className="lang" role="group" aria-label="Language">
              {(["ja", "en"] as const).map((l) => (
                <button
                  key={l}
                  className={l === lang ? "on" : ""}
                  onClick={() => switchLang(l)}
                >
                  {l === "ja" ? "日本語" : "English"}
                </button>
              ))}
            </div>
          </div>
        </header>

        {demo ? (
          <Keyboard
            demo
            onDisconnect={() => setDemo(false)}
            onUpdate={openPlan}
          />
        ) : (
          // No automatic reconnect: it opens a port by itself, and a click on "USB でつなぐ" while it is still
          // connecting fails with "The port is already open".
          <ZMKConnection
            renderDisconnected={({ connect, isLoading, error }) => (
              <section className="card connect">
                {isLoading ? (
                  <p>{t("つないでいます…")}</p>
                ) : (
                  <div className="row">
                    {isWebSerialSupported() && (
                      <button
                        className="primary"
                        onClick={() => connect(connectSerial)}
                      >
                        {t("USB でつなぐ")}
                      </button>
                    )}
                    <button onClick={() => setDemo(true)}>
                      {t("キーボードなしで試す")}
                    </button>
                  </div>
                )}
                {!isWebSerialSupported() && (
                  <p className="muted">
                    {t(
                      "Chrome・Edge、または Firefox 151 以降で開いてください（USB で書き込むのに Web Serial を使います）。"
                    )}
                  </p>
                )}
                {error && <p className="error">{error}</p>}
              </section>
            )}
            renderConnected={({ disconnect }) => (
              <Keyboard onDisconnect={disconnect} onUpdate={openPlan} />
            )}
          />
        )}

        <footer className="foot">
          <a
            href={`https://github.com/${GITHUB_REPO}`}
            target="_blank"
            rel="noreferrer"
          >
            {GITHUB_REPO}
          </a>
          <span>MIT</span>
          <a href="licenses.txt" target="_blank" rel="noreferrer">
            {t("ライセンス")}
          </a>
        </footer>
        {/* Outside the connection: the connected half reboots into its bootloader, which ends the connection
          (and unmounts the keyboard's screen) while the update goes on. */}
        {plan && <UpdateDialog plan={plan} onClose={() => setPlan(null)} />}
      </div>
    </LayoutContext.Provider>
  );
}

/** One connected keyboard (or the demo): its halves' versions, the newest version, and the ways to update. */
function Keyboard({
  demo,
  onDisconnect,
  onUpdate,
}: {
  demo?: boolean;
  onDisconnect: () => void;
  onUpdate: (plan: UpdatePlan) => void;
}) {
  const { settings, available, missingCustomSettings } = useFwSettings();
  const { locked } = useStudioLockState();
  const connection = useContext(ZMKAppContext)?.state.connection ?? null;
  const { setLayout } = useContext(LayoutContext);
  useEffect(() => {
    // The physical layout needs Studio unlocked; until then the pictures are plain.
    if (demo || locked || !connection) return;
    let live = true;
    readLayout(connection).then(
      (keys) => {
        if (live) setLayout(keys ? halvesOf(keys) : null);
      },
      () => {}
    );
    return () => {
      live = false;
    };
  }, [demo, locked, connection, setLayout]);
  const [kb, setKb] = useState<KeyboardFw | null>(demo ? DEMO : null);
  const [fetched, setFetched] = useState<FirmwareManifest | null | undefined>(
    undefined
  );
  const [error, setError] = useState("");
  /** What was pressed, asked about before it starts: once it runs, the cable must stay in until it ends. */
  const [asked, setAsked] = useState<{
    wipe: boolean;
    files?: Partial<Record<Side, ReadyFirmware>>;
  } | null>(null);

  useEffect(() => {
    if (demo || !settings) return;
    let live = true;
    readKeyboard(settings).then(
      (k) => {
        if (live) setKb(k);
      },
      (e) => {
        if (live) setError((e as Error).message);
      }
    );
    return () => {
      live = false;
    };
  }, [demo, settings]);

  const source = sourceOverride() ?? kb?.source ?? "";
  const folder = demo ? null : sourceFolder(source);
  useEffect(() => {
    if (demo || !kb || !folder) return;
    let live = true;
    fetchManifest(folder, kb.product || undefined).then(
      (m) => {
        if (live) setFetched(m);
      },
      (e) => {
        if (live) {
          setFetched(null);
          setError((e as Error).message);
        }
      }
    );
    return () => {
      live = false;
    };
  }, [demo, kb, folder]);
  // The demo's newest version; none without an update source; else the fetched list (undefined while it comes).
  const manifest = demo ? DEMO_MANIFEST : !folder ? null : fetched;

  if (!demo && !available)
    return (
      <section className="card">
        <p>
          {t(
            "キーボードの FW に zmk-feature-web-firmware-updater が入っていません。"
          )}
        </p>
        <Disconnect onClick={onDisconnect} />
      </section>
    );
  if (!demo && missingCustomSettings)
    return (
      <section className="card">
        <p className="error">
          {t(
            "キーボードの FW に zmk-feature-custom-settings の Studio の窓口がありません。"
          )}
        </p>
        <Disconnect onClick={onDisconnect} />
      </section>
    );
  if (!kb)
    return (
      <section className="card">
        <p className="muted">{t("FW の情報を読んでいます…")}</p>
        {error && <p className="error">{error}</p>}
      </section>
    );

  const central = kb.central;
  const update = (
    wipe: boolean,
    files?: Partial<Record<Side, ReadyFirmware>>
  ) => {
    if (!central) return;
    onUpdate({
      central: central.side,
      // Files chosen by hand are not the published list's: their version is not compared after the update.
      folder: files ? null : folder,
      files,
      wipe,
      product: kb.product || undefined,
      self:
        !demo && settings?.call && kb.features.includes(SELF_FEATURE)
          ? { call: settings.call, relay: !!central.relay }
          : undefined,
      rebootCentral: async (w) => {
        if (!demo && settings)
          await requestBootloader(settings, SOURCE_LOCAL, w);
      },
      // After a self-update: the versions, over the port the connected half came back on.
      verify: (port) =>
        port ? readVersionsOverUsb(port) : Promise.reject(Error("no port")),
      ...(demo
        ? {
            demo: {
              tag: manifest?.tag ?? "v1.1.0",
              self: kb.features.includes(SELF_FEATURE),
            },
          }
        : {}),
    });
  };
  const sides: Side[] =
    central?.side === "unibody" ? ["unibody"] : ["left", "right"];
  const other =
    central && central.side !== "unibody"
      ? central.side === "right"
        ? "left"
        : "right"
      : null;
  const blocked =
    !demo && locked
      ? t(
          "Studio のロックを解除すると、更新できます。キーボードで解除のキーを押してください。"
        )
      : "";

  // Every half already runs the newest version: the button writes it again (to repair a half), quietly.
  const allLatest = !!central && upToDate(kb.halves, manifest?.tag, !!other);
  // The keyboard runs a self-update version: its steps differ (the other half first, nothing to pick).
  const self = kb.features.includes(SELF_FEATURE);
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>
            {kb.product || t("キーボード")}
            {demo && <span className="chip warn">{t("デモ")}</span>}
          </h2>
          <Disconnect onClick={onDisconnect} />
        </div>
        <SectionLabel text="CURRENT" />
        <div className={`halves n${sides.length}`}>
          {sides.map((side) => (
            <HalfCard
              key={side}
              side={side}
              half={kb.halves.find((h) => h.side === side)}
              latest={manifest?.tag}
              connected={central?.side === side}
            />
          ))}
        </div>
        <Compare halves={kb.halves} central={central} other={other} />
      </section>

      <section className="card">
        <SectionLabel text="UPDATE" />
        <div className="latest">
          <div>
            <p className="eyebrow">{t("最新の版")}</p>
            <p className="tag">
              {manifest === undefined ? "…" : manifest ? manifest.tag : "—"}
            </p>
            <p className="muted small">
              {manifest === undefined
                ? t("確かめています…")
                : manifest
                  ? localDate(manifest.published)
                  : folder
                    ? t("見つかりません")
                    : ""}
              {folder && (
                <>
                  {" "}
                  · {t("公開先")} <code>{new URL(folder).host}</code>
                </>
              )}
            </p>
          </div>
          {blocked ? (
            <p className="notice warn narrow">{blocked}</p>
          ) : (
            <button
              className={allLatest ? "wide" : "primary wide"}
              disabled={!manifest || !central}
              onClick={() => setAsked({ wipe: false })}
            >
              {allLatest ? t("もう一度書き込む") : t("最新にする")}
            </button>
          )}
        </div>
        {!folder && !demo && (
          <p className="muted small">
            {t(
              "この FW には公開先が設定されていないので、最新の版を確かめられません。下の「FW のファイルを選んで書き込む」から、ファイルを選んで書けます。"
            )}
          </p>
        )}
        <p className="muted small rule">
          {allLatest && (
            <>
              {other ? t("両手とも最新です。") : t("最新です。")}
              <br />
            </>
          )}
          {self ? (
            <>
              {other && central
                ? t`USB でつないだまま、${sideName(other)}（${sideName(central.side)}を通して）→ ${sideName(central.side)}の順に書き込みます。ケーブルの差し替えも、一覧から選ぶ操作もありません。`
                : t(
                    "USB でつないだまま書き込みます。一覧から選ぶ操作はありません。"
                  )}
              <br />
              {t("設定（キーマップ・コンボなど）は残ります。")}
            </>
          ) : (
            <>
              {other && central
                ? t`USB でつないで、${sideName(central.side)} → ${sideName(other)}の順に書き込みます。キーボードのボタンを押す必要はありません。`
                : t(
                    "USB でつないで書き込みます。キーボードのボタンを押す必要はありません。"
                  )}
              <br />
              {t("設定（キーマップ・コンボなど）は残ります。")}
              <br />
              {t(
                "はじめての更新では、途中でブラウザの一覧から選ぶ操作があります。書き込み中のキーボードは使えないので、マウスやほかのキーボードを用意してください。"
              )}
            </>
          )}
        </p>
        {error && <p className="error">{error}</p>}
      </section>

      {!blocked && central && (
        <div className="extras">
          <More danger summary={t("設定をすべて消して最新にする")}>
            <p>
              {t(
                "キーマップなどの設定がおかしくなり、元に戻らないときに使います。"
              )}
              <br />
              {t("両手の設定をすべて消してから、最新の FW を書き込みます。")}
            </p>
            <button
              className="danger"
              disabled={!manifest}
              onClick={() => setAsked({ wipe: true })}
            >
              {t("設定を消して最新にする")}
            </button>
          </More>
          <More quiet summary={t("FW のファイルを選んで書き込む")}>
            <TestFiles
              sides={sides}
              onWrite={(files) => setAsked({ wipe: false, files })}
            />
          </More>
        </div>
      )}

      {asked && (
        <Modal>
          <h2>
            {asked.wipe
              ? t("設定を消して最新にしますか？")
              : asked.files
                ? t("選んだ FW を書き込みますか？")
                : allLatest
                  ? t`${manifest?.tag ?? ""} をもう一度書き込みますか？`
                  : t`FW を ${manifest?.tag ?? ""} に更新しますか？`}
          </h2>
          {asked.wipe && (
            <p>
              {t("両手の設定をすべて消してから、最新の FW を書き込みます。")}
              <br />
              {t(
                "キーマップ・コンボ・マクロ・Bluetooth の登録なども消えます。"
              )}
              <br />
              {t("残したい設定は、先にバックアップしてください。")}
            </p>
          )}
          <p className="notice warn">
            {self && !asked.wipe
              ? t(
                  "「完了」が出るまで、電源を切らず、USB ケーブルを抜かないでください。"
                )
              : t(
                  "画面に案内が出るまで、USB ケーブルを抜かず、電源も切らないでください。"
                )}
          </p>
          {!asked.wipe && (
            <p>
              {t(
                "終わるまで数分かかります。その間、キーボードを使えないことがあります。"
              )}
              <br />
              {t("設定（キーマップ・コンボなど）は残ります。")}
              <br />
              {t("ほかのアプリで変えて、まだ保存していない設定は消えます。")}
            </p>
          )}
          <div className="row end">
            <button onClick={() => setAsked(null)}>{t("やめる")}</button>
            <button
              className={asked.wipe ? "danger solid" : "primary"}
              onClick={() => {
                setAsked(null);
                update(asked.wipe, asked.files);
              }}
            >
              {asked.wipe
                ? t("消して最新にする")
                : asked.files || allLatest
                  ? t("書き込む")
                  : t("更新する")}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** A small label over a part of a card, with a line to its right (CURRENT, UPDATE), as in 4mple Keeb Studio. */
function SectionLabel({ text }: { text: string }) {
  return (
    <div className="section-label">
      <span>{text}</span>
    </div>
  );
}

/** The theme, one button going round ライト → ダーク → OS に合わせる (as 4mple Keeb Studio's header). */
function ThemeButton({
  theme,
  onTheme,
}: {
  theme: Theme;
  onTheme: (theme: Theme) => void;
}) {
  const next = { light: "dark", dark: "os", os: "light" } as const;
  const name = {
    light: t("ライト"),
    dark: t("ダーク"),
    os: t("OS に合わせる"),
  }[theme];
  return (
    <button
      className="icon"
      title={t`テーマ：${name}`}
      aria-label={t`テーマ：${name}`}
      onClick={() => onTheme(next[theme])}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {theme === "light" ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        ) : theme === "dark" ? (
          <path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />
        ) : (
          <>
            <rect x="3" y="4" width="18" height="12" rx="2" />
            <path d="M8 20h8M12 16v4" />
          </>
        )}
      </svg>
    </button>
  );
}

function Disconnect({ onClick }: { onClick: () => void }) {
  return (
    <button className="ghost" onClick={onClick}>
      {t("切断")}
    </button>
  );
}

function HalfCard({
  side,
  half,
  latest,
  connected,
}: {
  side: Side;
  half?: HalfInfo;
  latest?: string;
  connected: boolean;
}) {
  const newest = !!(half && latest && half.version === latest),
    older = !!(half && latest && !newest);
  return (
    <div className="half">
      <div className="half-head">
        <span className="mono label">{side.toUpperCase()}</span>
        {newest ? (
          <span className="chip ok">{t("最新")}</span>
        ) : older ? (
          <span className="chip">{t("新しい版があります")}</span>
        ) : null}
      </div>
      <KeyboardPicture side={side} />
      <div className="half-foot">
        <strong>{sideName(side)}</strong>
        {connected && (
          <span className="muted small">{t("いまつないでいる側")}</span>
        )}
      </div>
      <span className="mono version">
        {half?.version ?? t("版を読めませんでした")}
      </span>
    </div>
  );
}

export function Compare({
  halves,
  central,
  other,
}: {
  halves: HalfInfo[];
  central: HalfInfo | null;
  other: Side | null;
}) {
  const c = compareHalves(halves);
  if (c === "compat")
    return (
      <p className="notice warn strong" role="alert">
        {t(
          "左右の FW の組み合わせが合っていません。両手を同じ版にしてください。"
        )}
      </p>
    );
  if (c === "version")
    return (
      <p className="notice warn">
        {t(
          "左右の版が違います。動きますが、両手を同じ版にするのがおすすめです。"
        )}
      </p>
    );
  // A central without the relay cannot tell the other half's version: not a problem, it is checked when connected.
  if (c === "one" && other && central?.relay === false)
    return (
      <p className="notice">{t`${sideName(other)}の版は、USB でつないだときに確かめます。`}</p>
    );
  if (c === "one" && other && central)
    return (
      <p className="notice warn">{t`${sideName(other)}の版を読めませんでした。更新はそのままできます（届かないときは、${sideName(other)}を USB でつないで書き込みます）。`}</p>
    );
  return null;
}

/** A plain half (or unibody) outline: rows of key caps. */
function KeyboardPicture({
  side,
  state,
}: {
  side: Side;
  state?: "wait" | "now" | "done";
}) {
  const { layout } = useContext(LayoutContext);
  const keys = layout?.[side];
  if (keys?.length)
    return <LayoutPicture keys={keys} side={side} state={state} />;
  const cols = side === "unibody" ? 10 : 5,
    rows = 3;
  return (
    <svg
      className={`kb ${state ?? ""}`}
      viewBox={`0 0 ${cols * 22 + 12} ${rows * 22 + 34}`}
      role="img"
      aria-label={sideName(side)}
    >
      <rect
        className="kb-case"
        x="1"
        y="1"
        width={cols * 22 + 10}
        height={rows * 22 + 32}
        rx="8"
      />
      {Array.from({ length: rows * cols }, (_, i) => (
        <rect
          key={i}
          className="kb-key"
          x={6 + (i % cols) * 22}
          y={6 + Math.floor(i / cols) * 22}
          width="18"
          height="18"
          rx="3"
        />
      ))}
      {Array.from({ length: side === "unibody" ? 6 : 3 }, (_, i) => (
        <rect
          key={`t${i}`}
          className="kb-key"
          x={
            (side === "left" ? cols * 22 - 60 : 6) +
            i * 22 +
            (side === "unibody" ? 50 : 0)
          }
          y={6 + rows * 22 + 4}
          width="18"
          height="18"
          rx="3"
        />
      ))}
    </svg>
  );
}

/** One half drawn from the keyboard's physical layout (hundredths of a key; rotations around rx, ry). */
function LayoutPicture({
  keys,
  side,
  state,
}: {
  keys: LayoutKey[];
  side: Side;
  state?: "wait" | "now" | "done";
}) {
  // The box around every key's rotated corners.
  const corners = keys.flatMap((k) => {
    const a = (k.r / 100) * (Math.PI / 180);
    return [
      [k.x, k.y],
      [k.x + k.width, k.y],
      [k.x, k.y + k.height],
      [k.x + k.width, k.y + k.height],
    ].map(([x, y]) => [
      k.rx + (x - k.rx) * Math.cos(a) - (y - k.ry) * Math.sin(a),
      k.ry + (x - k.rx) * Math.sin(a) + (y - k.ry) * Math.cos(a),
    ]);
  });
  const xs = corners.map((c) => c[0]),
    ys = corners.map((c) => c[1]);
  const pad = 20;
  const minX = Math.min(...xs) - pad,
    minY = Math.min(...ys) - pad;
  const w = Math.max(...xs) - minX + pad,
    h = Math.max(...ys) - minY + pad;
  return (
    <svg
      className={`kb ${state ?? ""}`}
      viewBox={`${minX} ${minY} ${w} ${h}`}
      role="img"
      aria-label={sideName(side)}
    >
      <rect
        className="kb-case"
        x={minX + 4}
        y={minY + 4}
        width={w - 8}
        height={h - 8}
        rx="24"
        vectorEffect="non-scaling-stroke"
      />
      {keys.map((k, i) => (
        <rect
          key={i}
          className="kb-key"
          x={k.x + 6}
          y={k.y + 6}
          width={k.width - 12}
          height={k.height - 12}
          rx="12"
          vectorEffect="non-scaling-stroke"
          transform={k.r ? `rotate(${k.r / 100} ${k.rx} ${k.ry})` : undefined}
        />
      ))}
    </svg>
  );
}

function More({
  summary,
  danger,
  quiet,
  children,
}: {
  summary: string;
  danger?: boolean;
  quiet?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      className={`more ${danger ? "danger" : ""} ${quiet ? "quiet" : ""}`}
    >
      <summary>{summary}</summary>
      <div className="more-body">{children}</div>
    </details>
  );
}

function TestFiles({
  sides,
  onWrite,
}: {
  sides: Side[];
  onWrite: (files: Partial<Record<Side, ReadyFirmware>>) => void;
}) {
  const [files, setFiles] = useState<Partial<Record<Side, ReadyFirmware>>>({});
  const [errors, setErrors] = useState<Partial<Record<Side, string>>>({});
  const choose = async (side: Side, file: File | undefined) => {
    if (!file) return;
    setFiles((f) => ({ ...f, [side]: undefined }));
    setErrors((e) => ({ ...e, [side]: undefined }));
    try {
      const image = imageOf(new Uint8Array(await file.arrayBuffer()));
      checkImage(image, side);
      setFiles((f) => ({
        ...f,
        [side]: {
          tag: imageHalf(image)?.version ?? file.name,
          side,
          name: file.name,
          image,
        },
      }));
    } catch (e) {
      setErrors((x) => ({ ...x, [side]: (e as Error).message }));
    }
  };
  return (
    <div className="files">
      <div className={`halves n${sides.length}`}>
        {sides.map((side) => {
          const f = files[side],
            err = errors[side];
          return (
            <label key={side} className="file">
              <span className="row between">
                <strong>{sideName(side)}</strong>
                {f ? (
                  <span className="chip ok">
                    {SOFTDEVICE_NAME[f.image.start] ?? ""}
                  </span>
                ) : (
                  <span className="muted small">.uf2</span>
                )}
              </span>
              <span
                className={`mono small ${err ? "error" : f ? "" : "muted"}`}
              >
                {err ?? f?.name ?? t("クリックしてファイルを選ぶ")}
              </span>
              <input
                type="file"
                accept=".uf2"
                onChange={(e) => void choose(side, e.target.files?.[0])}
              />
            </label>
          );
        })}
      </div>
      <div className="row end">
        <button
          disabled={sides.some((s) => !files[s])}
          onClick={() => onWrite(files)}
        >
          {t("選んだファイルを書き込む")}
        </button>
      </div>
    </div>
  );
}

function Modal({ children }: { children: ReactNode }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true">
      <div className="modal">{children}</div>
    </div>
  );
}

/** The update, step by step (core/updater.ts does the work). */
function UpdateDialog({
  plan,
  onClose,
}: {
  plan: UpdatePlan;
  onClose: () => void;
}) {
  const [, rerender] = useReducer((x) => x + 1, 0);
  const updater = useMemo(() => new Updater(plan, rerender), [plan]);
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void updater.start();
    }
  }, [updater]);

  const { step, error, peripheral } = updater;
  const central = plan.central;
  // In the order they are written: a self-update does the other half first.
  const sides: Side[] = !peripheral
    ? [central]
    : plan.self?.relay && !plan.wipe
      ? [peripheral, central]
      : [central, peripheral];
  // A stage that failed has stopped: 「やめる」 and 「もう一度」 show again (a failed write kept them hidden).
  const busy =
    !error &&
    (step.at === "prepare" ||
      step.at === "reboot" ||
      step.at === "write" ||
      step.at === "apply" ||
      step.at === "verify");
  const percent =
    step.at === "write" && step.progress
      ? Math.round((step.progress.sent / step.progress.total) * 100)
      : 0;
  const tag = updater.firmware[central]?.tag;

  const stateOf = (
    side: Side
  ): { state: "wait" | "now" | "done"; label: string } => {
    if (step.at === "apply" && step.side === side)
      return { state: "now", label: t("書き換え中") };
    if (step.at === "verify") return { state: "now", label: t("確認中") };
    if (step.at === "done" || updater.done.includes(side))
      return { state: "done", label: t("完了") };
    // Before a half is named (preparing), the connected one is the one at work.
    const now = "side" in step ? step.side === side : side === central;
    if (!now) return { state: "wait", label: t("待機") };
    const label =
      step.at === "prepare"
        ? t("準備中")
        : step.at === "reboot"
          ? t("書き込みモードへ")
          : step.at === "pick"
            ? t("許可待ち")
            : step.at === "write"
              ? step.progress?.phase === "erase"
                ? t("前の FW を消去")
                : `${percent}%`
              : step.at === "plug"
                ? t("USB でつなぐ")
                : "";
    return { state: "now", label };
  };

  const message =
    step.at === "prepare" ? (
      t("最新の FW を取ってきています…")
    ) : step.at === "reboot" ? (
      <>
        {t`${sideName(step.side)}を書き込みモードにしています…`}
        <br />
        <span className="muted small">{t`書き込みモードにすると、${sideName(step.side)}との接続が切れます。この画面はそのまま続きます。`}</span>
      </>
    ) : step.at === "pick" ? (
      <>
        {t`書き込みを始めるには、ブラウザで${sideName(step.side)}への接続を許可します。「許可して続ける」を押し、出てきた一覧の項目を選んで「接続」を押してください。`}
        <br />
        <span className="muted small">
          {t(
            "この許可は最初の 1 回だけです。書き込み中のキーボードは使えないので、マウスやほかのキーボードで選んでください。"
          )}
        </span>
      </>
    ) : step.at === "write" ? (
      step.via === "relay" ? (
        <>
          {t`${sideName(central)}を通して、${sideName(step.side)}に無線で送っています。両手とも電源を切らないでください。`}
          <br />
          <span className="muted small">
            {updater.peripheralCable
              ? t`${sideName(step.side)}は、${sideName(central)}のあとで USB でつないで送ります。`
              : t`${sideName(step.side)}のケーブルは要りません。送り終えると${sideName(step.side)}が再起動し、続けて${sideName(central)}を更新します。`}
          </span>
        </>
      ) : step.via === "studio" ? (
        t`${sideName(step.side)}に送っています。ケーブルを抜かないでください。送り終えると再起動します。`
      ) : step.progress?.phase === "erase" ? (
        t`${sideName(step.side)}の前の FW を消しています。ケーブルを抜かないでください。`
      ) : (
        t`${sideName(step.side)}に書き込んでいます。ケーブルを抜かないでください。`
      )
    ) : step.at === "apply" ? (
      <>
        {t`${sideName(step.side)}が新しい FW に書き換えています。終わるまで、ケーブルを抜かず、電源も切らないでください（あと約 ${step.left} 秒）。`}
        <br />
        <span className="muted small">
          {t`途中で電源が切れると、${sideName(step.side)}は書き込みモードになります。そのときは、出てきたドライブに${sideName(step.side)}用の .uf2 をコピーすると戻せます。`}
        </span>
      </>
    ) : step.at === "verify" ? (
      t`${sideName(central)}につなぎ直して、版を確かめています…`
    ) : step.at === "plug" ? (
      <>
        {t`${sideName(central)}は終わりました。`}
        <br />
        {t`${sideName(central)}のケーブルを外して、${sideName(step.side)}を USB でつないでください。つなぐと自動で始まります（始まらないときは「${sideName(step.side)}をつないだ」を押してください）。`}
      </>
    ) : (
      <>
        {t`${tag ?? ""}にしました。`}
        <br />
        <span className="muted small">
          {updater.verified
            ? t("キーボードから版を読み直して、確かめました。")
            : t("つなぎ直すと、版を確かめられます。")}
        </span>
      </>
    );

  return (
    <Modal>
      <p className="eyebrow">FIRMWARE · USB</p>
      <h2>
        {plan.wipe
          ? t("設定を消して最新にする")
          : plan.files
            ? t("選んだ FW を書き込む")
            : t("FW を最新にする")}
      </h2>
      <div className="row">
        {tag && <span className="chip mono">{tag}</span>}
        {plan.wipe && <span className="chip danger">{t("設定を消す")}</span>}
        {plan.demo && <span className="chip warn">{t("デモ")}</span>}
      </div>
      <div className={`halves n${sides.length}`}>
        {sides.map((side, i) => {
          const { state, label } = stateOf(side);
          return (
            <div key={side} className={`half step ${state}`}>
              <div className="half-head">
                <span className="mono label">{`0${i + 1} · ${side.toUpperCase()}`}</span>
                <span
                  className={`chip ${state === "done" ? "ok" : state === "now" ? "now" : ""}`}
                >
                  {label}
                </span>
              </div>
              <KeyboardPicture side={side} state={state} />
              <div className="bar">
                <div
                  style={{
                    width:
                      state === "done"
                        ? "100%"
                        : state === "now" && step.at === "write"
                          ? `${percent}%`
                          : state === "now" && step.at === "apply"
                            ? "100%"
                            : "0%",
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
      <div className="message">
        {message}
        {!plan.demo &&
          isMac() &&
          (step.at === "reboot" || (step.at === "write" && !step.via)) && (
            <>
              <br />
              <span className="muted small">
                {t(
                  "Mac で「ディスクの不正な取り出し」と出ることがありますが、問題ありません。"
                )}
              </span>
            </>
          )}
      </div>
      {error && <p className="error">{error}</p>}
      {plan.demo && (
        <p className="muted small">
          {t("デモです。キーボードには何も書き込みません。")}
        </p>
      )}
      <div className="row end">
        {step.at !== "done" && !busy && (
          <button onClick={onClose}>{t("やめる")}</button>
        )}
        {error && !busy && (
          <button onClick={() => void updater.retry()}>{t("もう一度")}</button>
        )}
        {step.at === "write" &&
          step.via === "relay" &&
          !error &&
          !updater.peripheralCable && (
            <button onClick={() => updater.usePeripheralCable()}>
              {t`${sideName(step.side)}を USB でつないで送る（速い）`}
            </button>
          )}
        {step.at === "pick" && !error && (
          <button className="primary" onClick={() => void updater.pick()}>
            {t("許可して続ける")}
          </button>
        )}
        {step.at === "plug" && !error && (
          <button
            className="primary"
            onClick={() => void updater.peripheralPlugged()}
          >{t`${sideName(step.side)}をつないだ`}</button>
        )}
        {step.at === "done" && (
          <button className="primary" onClick={onClose}>
            {t("閉じる")}
          </button>
        )}
      </div>
    </Modal>
  );
}
