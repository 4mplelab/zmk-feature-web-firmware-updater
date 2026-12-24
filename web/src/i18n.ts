/**
 * Japanese (the source text) and English. A text with values is a template literal, t`…${x}…`, looked up as "…{0}…".
 * The core parts use the same t (setText in main.tsx).
 */
import type { Text } from "./core/text";

export type Lang = "ja" | "en";

const en: Record<string, string> = {
  // the page
  "テーマ：{0}": "Theme: {0}",
  表示: "Appearance",
  "OS に合わせる": "OS",
  ライト: "Light",
  ダーク: "Dark",
  "FW を最新にする": "Update the firmware",
  "ブラウザで「最新にする」を押すだけ。ダウンロードもファイルのコピーも要りません。":
    "Press Update in your browser. No download, no drag-and-drop.",
  ライセンス: "Licenses",
  "USB でつなぐ": "Connect over USB",
  キーボードなしで試す: "Try without a keyboard",
  "つないでいます…": "Connecting…",
  "Chrome・Edge、または Firefox 151 以降で開いてください（USB で書き込むのに Web Serial を使います）。":
    "Open this page in Chrome, Edge or Firefox 151+ (writing over USB uses Web Serial).",
  "キーボードの FW に zmk-feature-web-firmware-updater が入っていません。":
    "The keyboard's firmware does not have zmk-feature-web-firmware-updater.",
  "キーボードの FW に zmk-feature-custom-settings の Studio の窓口がありません。":
    "The keyboard's firmware has no Studio access for zmk-feature-custom-settings.",
  "FW の情報を読んでいます…": "Reading the firmware information…",
  切断: "Disconnect",
  いまつないでいる側: "Connected",
  最新: "Newest",
  新しい版があります: "Update available",
  版を読めませんでした: "Version unknown",
  "左右の FW の組み合わせが合っていません。両手を同じ版にしてください。":
    "The halves' firmware does not match. Put the same version on both.",
  "左右の版が違います。動きますが、両手を同じ版にするのがおすすめです。":
    "The halves have different versions. They work, but the same version on both is best.",
  "{0}の版を読めませんでした。更新はそのままできます（届かないときは、{1}を USB でつないで書き込みます）。":
    "Could not read the {0} version. You can still update (if it cannot be reached, the {1} is written over its own USB connection).",
  最新の版: "Newest version",
  "確かめています…": "Checking…",
  見つかりません: "Not found",
  公開先: "From",
  最新にする: "Update",
  もう一度書き込む: "Write it again",
  "両手とも最新です。": "Both halves are up to date.",
  "最新です。": "Up to date.",
  "Studio のロックを解除すると、更新できます。キーボードで解除のキーを押してください。":
    "Unlock Studio to update: press the unlock key on the keyboard.",
  "USB でつないで、{0} → {1}の順に書き込みます。キーボードのボタンを押す必要はありません。":
    "Writes over USB: the {0}, then the {1}. No buttons to press on the keyboard.",
  "USB でつないで書き込みます。キーボードのボタンを押す必要はありません。":
    "Writes over USB. No buttons to press on the keyboard.",
  "設定（キーマップ・コンボなど）は残ります。":
    "Your settings (keymap, combos…) are kept.",
  "この FW には公開先が設定されていないので、最新の版を確かめられません。下の「FW のファイルを選んで書き込む」から、ファイルを選んで書けます。":
    "This firmware has no place set where its releases are published, so the newest version cannot be checked. You can still write files under “Choose firmware files and write them”.",
  設定をすべて消して最新にする: "Erase all settings and update",
  "キーマップなどの設定がおかしくなり、元に戻らないときに使います。":
    "For when the keymap or other settings are broken and cannot be put right.",
  "両手の設定をすべて消してから、最新の FW を書き込みます。":
    "Erases the settings of every half, then writes the newest firmware.",
  設定を消して最新にする: "Erase and update",
  "設定を消して最新にしますか？": "Erase the settings and update?",
  "キーマップ・コンボ・マクロ・Bluetooth の登録なども消えます。":
    "The keymap, combos, macros, Bluetooth pairings and the rest are erased too.",
  "残したい設定は、先にバックアップしてください。":
    "Back up anything you want to keep first.",
  消して最新にする: "Erase and update",
  "FW を {0} に更新しますか？": "Update the firmware to {0}?",
  "{0} をもう一度書き込みますか？": "Write {0} again?",
  "選んだ FW を書き込みますか？": "Write the chosen firmware?",
  "「完了」が出るまで、電源を切らず、USB ケーブルを抜かないでください。":
    "Until “Done” appears, do not switch the keyboard off or unplug the USB cable.",
  "画面に案内が出るまで、USB ケーブルを抜かず、電源も切らないでください。":
    "Do not unplug the USB cable or switch the keyboard off until the screen tells you to.",
  "終わるまで数分かかります。その間、キーボードを使えないことがあります。":
    "It takes a few minutes, and the keyboard may not work during that time.",
  "ほかのアプリで変えて、まだ保存していない設定は消えます。":
    "Settings changed in another app and not saved yet will be lost.",
  更新する: "Start the update",
  書き込む: "Write",
  やめる: "Cancel",
  "FW のファイルを選んで書き込む": "Choose firmware files and write them",
  クリックしてファイルを選ぶ: "Click to choose a file",
  選んだファイルを書き込む: "Write the chosen files",
  // the dialog
  設定を消す: "Erase settings",
  デモ: "Demo",
  完了: "Done",
  待機: "Waiting",
  準備中: "Preparing",
  書き込みモードへ: "To the bootloader",
  許可待ち: "Needs permission",
  "前の FW を消去": "Erasing",
  "最新の FW を取ってきています…": "Getting the newest firmware…",
  "{0}を書き込みモードにしています…": "Putting the {0} in its bootloader…",
  "書き込みモードにすると、{0}との接続が切れます。この画面はそのまま続きます。":
    "The {0} disconnects when it enters its bootloader. This page carries on.",
  "書き込みを始めるには、ブラウザで{0}への接続を許可します。「許可して続ける」を押し、出てきた一覧の項目を選んで「接続」を押してください。":
    "To write, let the browser connect to the {0}: press “Allow and continue”, choose it in the list and press “Connect”.",
  "Mac で「ディスクの不正な取り出し」と出ることがありますが、問題ありません。":
    "On a Mac, a “Disk Not Ejected Properly” notice may appear. Nothing is wrong.",
  "この許可は最初の 1 回だけです。書き込み中のキーボードは使えないので、マウスやほかのキーボードで選んでください。":
    "You give this permission only once. The keyboard being written cannot be used, so choose with a mouse or another keyboard.",
  "選んだ FW を書き込む": "Write the chosen firmware",
  "{0}の前の FW を消しています。ケーブルを抜かないでください。":
    "Erasing the {0}'s firmware. Do not unplug the cable.",
  "{0}に書き込んでいます。ケーブルを抜かないでください。":
    "Writing the {0}. Do not unplug the cable.",
  "{0}は終わりました。": "The {0} is done.",
  書き換え中: "Installing",
  確認中: "Checking",
  "{0}につなぎ直して、版を確かめています…":
    "Connecting to the {0} again to check the versions…",
  "{0}が起動しませんでした。{1}が書き込みモードになっていたら、「もう一度」を押すと書き直します（.uf2 をコピーしても戻せます）。":
    "The {0} did not start. If the {1} is in write mode, press Retry to write it again (copying the .uf2 also recovers it).",
  "{0}の版が {1} のままです（{2} になっていません）。「もう一度」を押すと、はじめから送り直します。":
    "The {0} is still {1} (not {2}). Press Retry to send it again from the start.",
  "{0}が新しい FW に書き換えています。終わるまで、ケーブルを抜かず、電源も切らないでください（あと約 {1} 秒）。":
    "The {0} is installing the new firmware. Do not unplug the cable or turn it off until it is done (about {1} s left).",
  "途中で電源が切れると、{0}は書き込みモードになります。そのときは、出てきたドライブに{1}用の .uf2 をコピーすると戻せます。":
    "If it loses power now, the {0} stays in write mode. Then copy the {1}'s .uf2 to the drive that appears to recover it.",
  "{0}が起動しませんでした。{1}が書き込みモード（USB のドライブ）になっていたら、そのドライブに{2}用の .uf2 をコピーすると戻せます。":
    "The {0} did not start. If the {1} is in write mode (a USB drive), copy the {2}'s .uf2 to that drive to recover it.",
  "{0}を通して、{1}に無線で送っています。両手とも電源を切らないでください。":
    "Sending to the {1} wirelessly, through the {0}. Keep both halves powered.",
  "{0}のケーブルは要りません。送り終えると{1}が再起動し、続けて{2}を更新します。":
    "The {0} needs no cable. When it is sent, the {1} restarts and the {2} is updated next.",
  "{0}に送っています。ケーブルを抜かないでください。送り終えると再起動します。":
    "Sending to the {0}. Do not unplug the cable. It restarts when done.",
  "Studio のロックがかかりました。キーボードで解除のキーを押してから、「もう一度」を押してください。":
    "Studio is locked. Press the unlock key on the keyboard, then press Retry.",
  "{0}は、{1}のあとで USB でつないで送ります。":
    "The {0} will be sent over USB after the {1}.",
  "{0}を USB でつないで送る（速い）": "Send the {0} over USB (faster)",
  "USB でつないだまま、{0}（{1}を通して）→ {2}の順に書き込みます。ケーブルの差し替えも、一覧から選ぶ操作もありません。":
    "Stays connected over USB and writes the {0} (through the {1}), then the {2}. No cable change, nothing to choose from a list.",
  "USB でつないだまま書き込みます。一覧から選ぶ操作はありません。":
    "Stays connected over USB and writes it. Nothing to choose from a list.",
  "{0}への書き込みが途中で止まりました（{1}）。前の FW のまま動いています。「もう一度」を押すと、はじめから送り直します。":
    "Sending to the {0} stopped ({1}). It still runs the previous firmware. Press Retry to send it again from the start.",
  "{0}のケーブルを外して、{1}を USB でつないでください。つなぐと自動で始まります（始まらないときは「{2}をつないだ」を押してください）。":
    "Unplug the {0} and connect the {1} over USB. It starts by itself (if it does not, press “{2} connected”).",
  "はじめての更新では、途中でブラウザの一覧から選ぶ操作があります。書き込み中のキーボードは使えないので、マウスやほかのキーボードを用意してください。":
    "The first update asks you to choose from the browser's list partway through. The keyboard being written cannot be used then, so have a mouse or another keyboard at hand.",
  "{0}をつないだ": "{0} connected",
  許可して続ける: "Allow and continue",
  もう一度: "Try again",
  閉じる: "Close",
  "{0}にしました。": "Updated to {0}.",
  "つなぎ直すと、版を確かめられます。": "Reconnect to check the versions.",
  "キーボードから版を読み直して、確かめました。":
    "The versions were read back from the keyboard and checked.",
  "デモです。キーボードには何も書き込みません。":
    "This is a demo: nothing is written to a keyboard.",
  // the core parts
  左手: "left half",
  右手: "right half",
  キーボード: "keyboard",
  "{0} につながらないため、最新の FW を取れませんでした。ネットにつながっているか確かめてください":
    "Could not get the newest firmware: {0} cannot be reached. Check your internet connection.",
  "最新の FW の一覧を取れませんでした（{0}）":
    "Could not get the list of the newest firmware ({0})",
  "この一覧は「{0}」の FW です。このキーボード（{1}）には使えません":
    "This list is firmware for “{0}”. It cannot be used for this keyboard ({1}).",
  "この FW の開始アドレス（0x{0}）は、このキーボードの書き込み用のものではありません":
    "This firmware starts at 0x{0}, which is not where this keyboard's firmware goes.",
  "このファイルは{0}用です。{1}には書けません":
    "This file is for the {0}. It cannot be written to the {1}.",
  "この FW は大きすぎます（設定の保存場所まで書いてしまいます）":
    "This firmware is too large (it would overwrite where the settings are kept).",
  "最新の版には、{0}をパソコンとつなぐ組み合わせの FW がありません":
    "The newest version has no firmware for the {0} connected to the computer.",
  "最新の FW に{0}用のファイルがありません":
    "The newest firmware has no file for the {0}.",
  "最新の FW の一覧に、別のサイトのファイルが書かれています。書き込みをやめました":
    "The firmware list points to a file on another site. Nothing was written.",
  "FW をダウンロードできませんでした（{0}）":
    "Could not download the firmware ({0})",
  "ダウンロードした FW が壊れています。もう一度試してください":
    "The downloaded firmware is broken. Try again.",
  "左手から応答がありません。この FW は USB での更新に対応していないかもしれません":
    "No answer from the half. Its firmware may not support updating over USB.",
  "{0}用の FW がありません": "There is no firmware for the {0}.",
  "選んだのは、書き込みモードにする前からつながっていた機器です。{0}を選んでください":
    "That device was already connected before the update started. Choose the {0}.",
  "書き込む FW がありません": "There is no firmware to write.",
  "選んだのは別のキーボード（{0}）でした。このキーボードの{1}をつないで選んでください":
    "That was another keyboard ({0}). Connect this keyboard's {1} and choose it.",
  "{0}の版は、USB でつないだときに確かめます。":
    "The {0}'s version is checked when you connect it over USB.",
  "選んだのは{0}でした。{1}をつないで選んでください":
    "That was the {0}. Connect the {1} and choose it.",
  "{0}から応答がありません。この FW は USB での更新に対応していないかもしれません":
    "No answer from the {0}. Its firmware may not support updating over USB.",
  "{0}が書き込みモードに入れませんでした":
    "The {0} could not enter its bootloader.",
  "UF2 ファイルではありません（大きさが 512 バイト単位ではありません）":
    "Not a UF2 file (its size is not a multiple of 512 bytes).",
  "UF2 ファイルではありません": "Not a UF2 file.",
  "nRF52840 用の UF2 ではありません": "Not a UF2 for the nRF52840.",
  "UF2 のブロックが壊れています": "A UF2 block is broken.",
  "UF2 が空です": "The UF2 is empty.",
  "UF2 の範囲が広すぎます": "The UF2 covers too wide a range.",
  "この FW の開始アドレス（0x{0}）は、どの SoftDevice 用か分かりません":
    "Firmware starting at 0x{0}: unknown SoftDevice.",
  "キーボードから応答がありません（書き込みモードになっているか確かめてください）":
    "No answer from the keyboard (check that it is in its bootloader).",
  キーボードとの接続が切れました: "The connection to the keyboard was lost.",
};

let lang: Lang = "ja";
try {
  const saved = localStorage.getItem("web-firmware-updater:lang");
  if (saved === "ja" || saved === "en") lang = saved;
  else if (!navigator.language.startsWith("ja")) lang = "en";
} catch {
  /* no storage */
}

export const getLang = () => lang;
export function setLang(next: Lang) {
  lang = next;
  try {
    localStorage.setItem("web-firmware-updater:lang", next);
  } catch {
    /* no storage */
  }
}

const fill = (text: string, values: unknown[]) =>
  text.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)]));

export const t: Text = (text, ...values) => {
  const key =
    typeof text === "string"
      ? text
      : text.reduce(
          (s, part, i) => s + part + (i < text.length - 1 ? `{${i}}` : ""),
          ""
        );
  const found = lang === "en" ? en[key] : undefined;
  return fill(found ?? key, values);
};

/** Keys without an English text (a test checks there are none in the page and the core parts). */
export const missingEnglish = (keys: string[]) =>
  keys.filter((k) => !(k in en));
