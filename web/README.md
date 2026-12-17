# 更新ページ（web/）

[更新ページ](https://4mplelab.github.io/zmk-feature-web-firmware-updater/)のソースです。React + Vite。

| 場所                   | 中身                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `src/core/`            | 画面を持たない部品（書き込み・確認・手順）。自分のアプリにはここをコピーする |
| `src/App.tsx`          | 画面                                                                         |
| `src/useFwSettings.ts` | Studio の接続で、このモジュールの値を読み書きする                            |
| `src/layout.ts`        | 物理レイアウトから左右の図を作る                                             |
| `src/i18n.ts`          | 英語の文言                                                                   |

```sh
npm install
npm run dev     # 開発サーバー
npm test        # テスト
npm run build   # 本番ビルド
```

公開は `.github/workflows/web-ui.yml` が GitHub Pages に行います。

**フォークして自分の更新ページにするとき**

1. `web/` を変える
2. リポジトリの Settings → Pages → Source を **GitHub Actions** にする（push で公開されます）
3. `src/web_firmware_updater.c` の `ZMK_RPC_CUSTOM_SUBSYSTEM_UI_URLS` と、`web/index.html` の `og:url`・`og:image` を自分の Pages の URL にする
   - DYA Studio などからの案内が、自分のページに向きます
