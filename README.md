# ZMK Web Firmware Updater

[![Test](https://github.com/4mplelab/zmk-feature-web-firmware-updater/actions/workflows/zmk-module.yml/badge.svg)](https://github.com/4mplelab/zmk-feature-web-firmware-updater/actions/workflows/zmk-module.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Firmware update page](https://img.shields.io/badge/web-firmware%20update%20page-black)](https://4mplelab.github.io/zmk-feature-web-firmware-updater/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/update-dark.png">
  <img alt="ファームウェア更新ページ：左右の版と最新の版を並べて表示しているところ" src="docs/images/update-light.png" width="720">
</picture>

**ZMK キーボードの FW を、ブラウザから最新にする ZMK モジュールです。**

🌐 **ファームウェア更新ページ**：https://4mplelab.github.io/zmk-feature-web-firmware-updater/

---

## 💡 これは何？

[DYA Studio](https://studio.dya.cormoran.works/) のおかげで、キーマップや設定は FW を書き換えずに、ブラウザから変えられるようになりました。
それでも、FW そのものの更新だけは、ファイルをダウンロードしてドライブにコピーする昔のままです。

このモジュールを入れたキーボードは、ブラウザで **「最新にする」を押すだけ** で FW を更新できます。
FW のダウンロードも、ドライブへのコピーも、リセットボタンの 2 度押しも要りません。

## ✨ できること

| | 内容 |
| --- | --- |
| ⬆️ 最新にする | キーボードに設定した公開先から、最新の FW を取って書き込む |
| ↔️ 分割キーボード | つないだ側 → もう片方の順に、両手を書き込む |
| 🔍 確かめてから書く | 製品・左右・版・ファイルの中身を照合してから書く |
| 🧹 設定を消して入れ直す | キーマップなどがおかしくなったときに、設定を消して最新にする |
| 📄 手元のファイル | 自分でビルドした `.uf2` を選んで書き込む |
| 🔁 自己更新（任意） | 書き込みモードを使わず、キーボードが自分で書き換える。分割の左手も、つないだ側を通して受け取るので、ケーブルの差し替えが要らない |
| 🧩 作り込める | フォークして自分の更新ページにしたり、自分のアプリに組み込んだりできる |

## 🎯 対象

| | 対象 |
| --- | --- |
| ⌨️ キーボード | [DYA Studio](https://studio.dya.cormoran.works/) が使える ZMK の FW に、このモジュールを入れたもの |
| 🔌 ボード | **Adafruit nRF52 Bootloader**（とその派生）を使うもの<br>例：nice!nano ／ Seeed XIAO nRF52840 ／ Adafruit Feather nRF52840 |
| 🌐 ブラウザ | パソコンの Chrome・Edge |

> [!NOTE]
> 本家の ZMK には、まだ対応していません。対応できる作りにはしてあります（[詳しく](docs/reference.md#本家の-zmk-について)）。

---

## 📖 使い方

**用意するもの**

| | |
| --- | --- |
| 🌐 ブラウザ | パソコンの **Chrome** か **Edge** |
| 🔌 USB ケーブル | **データ通信のできるもの**（充電専用のケーブルでは、キーボードが見つかりません） |
| 🔓 ロックを解除するキー | 場所はキーボードの説明書を見てください |

**最新にする**

1. [ファームウェア更新ページ](https://4mplelab.github.io/zmk-feature-web-firmware-updater/)を開く
2. キーボードを USB でつなぎ、**「USB でつなぐ」** を押して、一覧からキーボードを選ぶ
3. キーボードでロックを解除する
   - いまの版と最新の版が表示されます
4. **「最新にする」** を押し、確認で **「更新する」** を押す
5. 画面の案内に従います。手順は、いまキーボードに入っている FW で変わります
   - **自己更新版**（作者が自己更新を有効にした FW）：待つだけです。分割キーボードは、もう片方 → つないだ側の順に書き込みます。もう片方は、つないだ側を通して受け取るので、ケーブルの差し替えも、一覧から選ぶ操作もありません。急ぐときは「USB でつないで送る（速い）」を押すと、もう片方を USB でつないで書き込めます
   - **書き込みモード更新版**（それ以外の FW）：キーボードが書き込みモードに切り替わります。一覧が出たら、新しく出た項目を選びます（初回だけ）。分割キーボードは、つないだ側が終わると「ケーブルを外して、もう片方の手を USB でつなぐ」よう案内が出ます。つなぎ替えて **「左手をつないだ」**（など）を押します。一覧が出たら、同じように選びます
   - 書き込みが終わると、キーボードは自動で再起動します。自己更新版は、送り終えたあとも、キーボードが自分で書き換えます（数十秒。画面に「書き換え中」と出ます）
6. **「完了」** と出たら終わりです。それまでは、ケーブルを抜かず、電源も切らないでください
   - 途中で電源が切れると、その側は書き込みモード（USB のドライブ）になります。USB でつなぎ直すと、画面が書き込みモードで書き直します（画面を閉じたあとなら、そのドライブにその側の .uf2 をコピーすると戻ります）
   - 自己更新版は、「完了」の前に、ページがつないだ側につなぎ直して、版を読み直します。読めたときは「キーボードから版を読み直して、確かめました。」と出ます。新しい版になっていない側があれば、その旨が出て、「もう一度」で送り直せます
   - FW の更新は USB でつないでいるときだけです（Bluetooth では更新できません。再起動したことを USB の口で確かめるため）

**かかる時間の目安**（参考：LisM、分割キーボード）

| | 時間 |
| --- | --- |
| 自己更新版 | 合わせて 2〜3 分（もう片方は無線で約 2 分、つないだ側は約 20 秒）。もう片方を USB で送ると、合わせて約 1 分 |
| 書き込みモード更新版 | 書き込みは片手 約 30 秒。つなぎ替えや一覧から選ぶ時間を合わせて、約 3 分 |

設定（キーマップ・コンボ・Bluetooth の登録など）は残ります。

**ほかの操作**

| 操作 | 使うとき |
| --- | --- |
| 設定をすべて消して最新にする | キーマップなどがおかしくなり、元に戻らないとき。設定はすべて消えます。自己更新版でも、書き込みモード更新の手順になります |
| FW のファイルを選んで書き込む | 作者から渡された `.uf2` など、手元のファイルを書くとき |

**困ったとき**

| 症状 | 確かめること |
| --- | --- |
| 一覧にキーボードが出ない | 別の USB ケーブルにする（充電専用のことが多い）。ハブを通さずにつなぐ |
| 「Studio のロックを解除すると、更新できます」と出る | キーボードでロックを解除するキーを押す |
| 書き込みモードの項目が出ない | キーボードを抜き差しして、もう一度「最新にする」を押す |
| 最新の版が「見つかりません」 | キーボードの作者が、まだ FW を公開していません |
| Mac で「ディスクの不正な取り出し」と出る | 書き込みのときに出ることがありますが、問題ありません。通知を閉じてください |

---

## 🚀 組み込み方（キーボードの作者）

**必要なもの**

| | 名前 | 役割 |
| --- | --- | --- |
| ⭐ このモジュール | [zmk-feature-web-firmware-updater](https://github.com/4mplelab/zmk-feature-web-firmware-updater) | 版・左右・FW の公開先をキーボードに記録し、更新ページから書き込みモードに切り替えられるようにする |
| ZMK | [cormoran/zmk](https://github.com/cormoran/zmk)（`main+dya`） | custom Studio RPC（DYA Studio の土台） |
| モジュール | [zmk-feature-custom-settings](https://github.com/cormoran/zmk-feature-custom-settings) | 値の読み書きと、左右の中継 |

**1. モジュールを足す**（`config/west.yml`）

```yaml
manifest:
  remotes:
    - name: cormoran
      url-base: https://github.com/cormoran
    - name: 4mplelab
      url-base: https://github.com/4mplelab
  projects:
    - name: zmk
      remote: cormoran
      revision: main+dya
      import: app/west.yml
    - name: zmk-feature-custom-settings
      remote: cormoran
      revision: main
    - name: zmk-feature-web-firmware-updater
      remote: 4mplelab
      revision: main
  self:
    path: config
```

**2. 有効にする**（`.conf`）

```ini
# 両手
CONFIG_ZMK_CUSTOM_SETTINGS=y
CONFIG_ZMK_CUSTOM_SETTINGS_SPLIT_RPC_RELAY=y      # 分割キーボードのとき
CONFIG_ZMK_WEB_FIRMWARE_UPDATER=y
CONFIG_ZMK_WEB_FIRMWARE_UPDATER_PRODUCT="my-keyboard"

# Studio を持つ側（分割ならセントラル）だけ
CONFIG_ZMK_STUDIO=y
CONFIG_ZMK_CUSTOM_SETTINGS_STUDIO_RPC=y
```

**3. snippet を付けてビルドする**（`build.yaml`）

```yaml
include:
  - board: xiao_ble//zmk
    shield: my_keyboard_right
    snippet: studio-rpc-usb-uart          # セントラル：Studio の USB
    artifact-name: my-keyboard-right-central
  - board: xiao_ble//zmk
    shield: my_keyboard_left
    snippet: web-firmware-updater-usb     # ペリフェラル：更新用の USB
    artifact-name: my-keyboard-left-peripheral
```

一体型のキーボードは、1 つ目だけで構いません。

**4. リリースのたびに FW を公開する**（リリースの workflow に足す）

```yaml
  pages:
    needs: build
    permissions: {contents: read, pages: write, id-token: write}
    uses: 4mplelab/zmk-feature-web-firmware-updater/.github/workflows/publish-firmware.yml@main
    with:
      product: my-keyboard
```

> [!IMPORTANT]
> リポジトリの設定を 2 つ変えてください。どちらかが欠けると公開の job が失敗し、ファームウェア更新ページから最新の FW が見つかりません。
>
> 1. **Settings → Pages → Source** を **GitHub Actions** にする
> 2. **Settings → Environments → github-pages → Deployment branches and tags** に、リリースのタグ（例：`v*`）を足す
>    - 1 をすると、GitHub は main ブランチからの公開だけを許します。リリースはタグから動くので、タグも許す必要があります

公開先は、ビルドしたリポジトリが自動で設定されます。何も設定しなくて構いません（フォークしたら、そのフォークが公開先になります）。

> [!TIP]
> GitHub Pages 以外にも置けます（https と CORS があれば、どの静的サイトでも）。→ [公開先](docs/reference.md#fw-の公開先)

**5. 自己更新を使う**（任意）

書き込みモード（ブートローダー）に入れずに、キーボードが新しい FW を受け取って、自分で書き換えます。分割キーボードのもう片方は、つないだ側を通して受け取ります。そのため、ケーブルの差し替えもポートの選択も要りません。

使える条件：

- nRF52840 で、外付けの QSPI フラッシュがある（例：Seeed XIAO nRF52840 の 2 MB）
- Adafruit nRF52 Bootloader を使っている
- 外付けフラッシュに、本体の FW の領域（`code_partition`）と同じ大きさの空きがある

新しい FW は、外付けフラッシュの中の、ここで決めた区画にだけ書きます。外付けフラッシュをほかのこと（ファイルや画像など）に使っているときは、それと重ならない場所を区画にしてください。

shield の `.dtsi` に区画を足します（XIAO の例。大きさは `code_partition` に合わせてください）。

```dts
&p25q16h {
    partitions {
        compatible = "fixed-partitions";
        #address-cells = <1>;
        #size-cells = <1>;

        fw_staging_partition: partition@0 {
            label = "fw-staging";
            reg = <0x00000000 0x000bd000>;
        };
    };
};

/ {
    chosen {
        zmk,web-firmware-updater-staging = &fw_staging_partition;
    };
};
```

両手の `.conf` で有効にします。

```ini
CONFIG_ZMK_WEB_FIRMWARE_UPDATER_SELF_UPDATE=y
```

ページは、いま動いている FW を見て、更新のやり方を選びます。自己更新を有効にした FW を「自己更新版」、そうでない FW を「書き込みモード更新版」と呼びます。

- 書き込みモード更新版から自己更新版へ：書き込みモード更新（書き込みモードに入れて書く、今までのやり方）を使います（最初の 1 回だけ）。分割キーボードでは、もう片方のケーブルの差し替えが要ります。
- 自己更新版から：どの FW へも自己更新で書けます。書き込みモード更新版に戻すこともできます。
- 「設定を消して最新にする」とき、自己更新を断られたとき（ブートローダーの設定が違う、など）：書き込みモード更新を使います（自動で切り替わります）。

もう片方は、つないだ側を通して送ります（LisM では 2 分ほど）。更新の画面で「USB でつないで送る（速い）」を押すと、つないだ側を書き終えたあとに、もう片方を USB でつないで送れます。

---

## 🔧 作り込む

- 🍴 **フォークして自分の更新ページにする**：`web/` を変えて、自分のリポジトリの Pages に公開できます。
  → [web/README.md](web/README.md)
- 🧩 **自分のアプリに組み込む**：画面を持たない部品（`web/src/core/`）だけを使えます。[4mple Keeb Studio](https://github.com/4mplelab/keeb-studio) がこの形です。
  → [組み込み方](docs/reference.md#自分のアプリに組み込む)

## 📚 ドキュメント

- [リファレンス](docs/reference.md)：キーボードに記録される値・公開先・書く前の確認・USB の窓口・自分のアプリへの組み込み
- [開発](docs/development.md)：テストの動かし方

## 📄 ライセンス

[MIT](LICENSE)
[cormoran/zmk-module-template-with-custom-studio-rpc](https://github.com/cormoran/zmk-module-template-with-custom-studio-rpc) から作りました。
