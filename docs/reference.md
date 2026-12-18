# リファレンス

- [キーボードに記録される値](#キーボードに記録される値)
- [FW の公開先](#fw-の公開先)
- [書く前の確認](#書く前の確認)
- [USB の窓口（ペリフェラル）](#usb-の窓口ペリフェラル)
- [自分のアプリに組み込む](#自分のアプリに組み込む)
- [本家の ZMK について](#本家の-zmk-について)

---

## キーボードに記録される値

ビルドのときに FW に記録され、更新ページが読み取ります（custom settings の名前空間 `simplelab__web_fw_updater` の、読み取り専用の値）。

| キー | 例 | 決まり方 |
| --- | --- | --- |
| `info` | `side=left;version=v2.1.0;compat=1` | 下の表 |
| `features` | `zfu1,self1,rip-alt` | `zfu1`、自己更新を有効にした FW（自己更新版）は `self1`、それと `CONFIG_ZMK_WEB_FIRMWARE_UPDATER_FEATURES`（自分のアプリで見る印） |
| `product` | `my-keyboard` | `CONFIG_ZMK_WEB_FIRMWARE_UPDATER_PRODUCT`。なければ shield 名から `_left` / `_right` を除いたもの |
| `bootloader` | `adafruit-nrf52` | `CONFIG_ZMK_WEB_FIRMWARE_UPDATER_BOOTLOADER` |
| `source` | `gh:owner/repo` | [公開先](#fw-の公開先) |
| `bootloader_request` | `1` / `2` | 更新ページが書く。`1` で書き込みモードへ、`2` は設定を消してから。Studio の解除が要る |

`info` の中身：

| 項目 | 決まり方 |
| --- | --- |
| `side` | `CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SIDE`。なければ、分割でない FW は `unibody`、分割は shield 名の `_left` / `_right` |
| `version` | タグのビルドならそのタグ。なければ zmk-config の `git describe`、それもなければ `dev`。手元のビルドは `-DZMK_WEB_FIRMWARE_UPDATER_VERSION=…` |
| `compat` | `CONFIG_ZMK_WEB_FIRMWARE_UPDATER_COMPAT`。左右でやり取りする中身が変わったときだけ上げる |
| `relay` | 分割のセントラルだけ。`1` はもう片方の値を中継する（1 本のケーブルで両手が分かる）、`0` はしない |

どの値も `CONFIG_ZMK_CUSTOM_SETTINGS_VALUE_MAX_SIZE`（64 バイト）に収まらないと、ビルドが止まります。

---

## FW の公開先

ビルドのときに、FW をどこで公開するかをキーボードに設定します（`CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SOURCE_…`）。
更新ページは、そこから最新の FW を探します。

| 選択 | キーボードに記録される値 | 更新ページが読むもの |
| --- | --- | --- |
| `GITHUB_PAGES`（既定） | `gh:owner/repo` | `https://owner.github.io/repo/firmware.json` |
| `URL` | `url:` + `CONFIG_ZMK_WEB_FIRMWARE_UPDATER_URL` | `<URL>/firmware.json` |
| `NONE` | なし | 手で選んだファイルだけ |

`gh:owner/repo` は、`CONFIG_ZMK_WEB_FIRMWARE_UPDATER_REPO` → GitHub Actions でビルドしたリポジトリ → zmk-config の `origin` の順に決まります。
ふつうは何も設定しなくて構いません。

**GitHub Pages 以外に置くとき**

- `firmware.json` と `.uf2` を同じサイトに置く
- https で配信する
- CORS（`Access-Control-Allow-Origin`）を付ける

Google ドライブや Dropbox の共有リンクは使えません。

**サイトの中身**は `scripts/firmware_pages.py` が作ります。
左右は FW の中の値から、役割はファイル名（`-cen` / `-central`、`-per` / `-peripheral`）から決めます。

---

## 書く前の確認

- 一覧（`firmware.json`）がこのキーボードのもの（`product`）で、ファイルが一覧と同じサイトにある
- ファイルの大きさと SHA-256、書き込む位置がブートローダーの SoftDevice に合う
- ファイルの中の左右が、書く手と合う
- 書き込み先は、書き込みモードにしたあとに新しく出た口だけ（前からあった口には書かない）
- キーボードの定義を知るアプリでは、設定の保存場所に重ならない

---

## USB の窓口（ペリフェラル）

Studio を持たない手（分割のペリフェラル）は、snippet `web-firmware-updater-usb` が足す USB の口で、1 行ずつ答えます。

| 送る行 | 返事 |
| --- | --- |
| `zfu1 info` | `zfu1 info side=…;version=…;compat=1;product=…;bootloader=…;source=…;features=…;nonce=1a2b3c4d` |
| `zfu1 boot <nonce>` | `zfu1 ok` のあと、書き込みモードへ |
| `zfu1 wipe <nonce>` | `zfu1 ok` のあと、設定を消して書き込みモードへ |
| `zfu1 self begin <大きさ> <CRC-32> [<開始アドレス>]` | `zfu1 self <エラー>`（自己更新版だけ。以下同じ。数は 16 進、エラーは 0 か負の errno） |
| `zfu1 self data <位置> <base64>` | 192 バイトまでを順に。受け取り済みの位置をもう一度送っても 0 |
| `zfu1 self check` | 受け取った FW の大きさ・CRC・ベクタテーブルを確かめる |
| `zfu1 self apply <nonce>` | もう一度確かめて `zfu1 self 0` を返し、少しあとで写して再起動する |
| ほかの `zfu1 …` | `zfu1 unknown` |
| それ以外 | 何も返さない |

- `nonce` は `info` のたびに新しい乱数で、いつも最後に付きます
- `boot` / `wipe` は直前の `nonce` で、1 回だけ、10 秒以内に限り受け付けます。違えば `zfu1 denied`
- ほかのアプリが新しい口に送る文字（モデムの問い合わせなど）には反応しません

> [!NOTE]
> XIAO nRF52840 のように、ボードが同じ名前のコンソール用の口も作る場合は、それを消してください。ブラウザで口を選ぶときに見分けられません。
> 例：[zmk-config-LisM](https://github.com/4mplelab/zmk-config-LisM) の `snippets/lism-peripheral/peripheral.overlay`

## 自己更新の Studio RPC

自己更新版は、このモジュールの Studio のサブシステム（`simplelab__web_fw_updater`）の custom call でも、同じ操作を受け付けます。分割では、つないだ側がもう片方へ中継します。Studio の解除が要ります。

| | 中身 |
| --- | --- |
| 送る payload | op（1 バイト：1 begin、2 data、3 check、4 apply）、相手（1 バイト：0 この手、1 もう片方）、a（4 バイト LE）、b（4 バイト LE）、data |
| begin | a＝大きさ、b＝CRC-32、data＝開始アドレス（4 バイト LE、省略できる） |
| data | a＝位置、data＝192 バイトまで |
| 返事 | op（1 バイト）、エラー（4 バイト LE、0 か負の errno） |

返事が来ない操作は、送り直して構いません（`web/src/core/self-update.ts` は 4 回まで送り直します）。

---

## 自分のアプリに組み込む

`web/src/core/`（React も Studio のクライアントも使わない）をコピーして、次を用意します。

- `FwSettings`：Studio の接続で、このモジュールの値を読み書きする（例：`web/src/useFwSettings.ts`）。自己更新には `call` も用意する（タイムアウトしても接続を止めない呼び出し。例：`web/src/rawCall.ts`）
- 文言：`setText` で自分のアプリの翻訳を渡す（文言は日本語。英語は `web/src/i18n.ts`）
- 画面：`Updater` の段階を表示する（例：`web/src/App.tsx` の `UpdateDialog`）

[4mple Keeb Studio](https://github.com/4mplelab/keeb-studio) がこの形で使っています。

---

## 本家の ZMK について

まだ対応していませんが、対応できる作りにしてあります。
USB の窓口から、更新に要る値をすべて Studio なしで読めるので、セントラルにも窓口を付ければ、窓口だけで更新できます。

その場合に今と変わること：

- もう片方の手の版は、その手をつないだときに分かる
- Studio も USB で使うキーボードでは、同じ名前の口が 2 つ並ぶ
