東方奇幻 1 到 4 人合作、3D 斜俯視動作遊戲的技術骨架（build in public）。

這一版有懸空平台、跟著自己角色的斜俯視鏡頭、手機觸控、以及 1 到 4 人的連線移動。技能鍵按下去會有反應，但還沒有角色能力、怪物或 Boss。模型是方塊和膠囊，美術之後再定。

## 需要

- Node.js 22 或更新
- 現代瀏覽器（手機瀏覽器或桌機皆可）

## 開始

```bash
npm install
npm run dev
```

`npm run dev` 會同時啟動：

- 遊戲伺服器（WebSocket）。位址來自環境變數 `HOST` 與 `PORT`，這個指令會設成 `127.0.0.1` 與 `8787`。
- 前端（Vite，`http://127.0.0.1:5173`）。瀏覽器連到目前網頁的 `/ws`，由 Vite 轉到遊戲伺服器。

瀏覽器打開 <http://127.0.0.1:5173> 。左上角是房間碼，網址會補上 `?room=XXXX`。Ctrl+C 會把兩個程序一起停掉。

只開一個視窗就是單人。

## 第二個玩家

第一個視窗的網址就是房間。點左上角的房間碼會複製網址（需要瀏覽器允許剪貼簿）。

- 同一台電腦：另開一個分頁，貼上同一個 `?room=XXXX` 網址。
- 手機：電腦跟手機在同一個網路時，用 Vite 終端機印出的 Network 位址，後面加上房間參數，例如 `http://<你的電腦位址>:5173/?room=XXXX`。不要把那個位址寫進程式。

最多 4 人。第 5 人會看到「房間已滿」。

## 操作

- 手機：左下搖桿移動，右下 1 / 2 / 3 是技能鍵。
- 桌機：WASD 或方向鍵移動，數字鍵 1 / 2 / 3 對應技能鍵。

直向和橫向都會重算鏡頭與按鈕位置。搖桿往上是往畫面上方走。

## 環境變數

伺服器位址只從環境變數讀。`.env.example` 是本機範例。

| 變數 | 誰用 | 說明 |
| --- | --- | --- |
| `HOST` | 遊戲伺服器 | 綁定的位址。`npm run dev` 設為 `127.0.0.1`。 |
| `PORT` | 遊戲伺服器、Vite 代理 | WebSocket 埠。`npm run dev` 設為 `8787`。 |
| `VITE_WS_URL` | 前端打包 | 有設的話，瀏覽器連這個 WebSocket URL。沒設就連目前網頁來源的 `/ws`。 |

直接啟動伺服器時要自己帶變數，例如 `HOST=127.0.0.1 PORT=8787 npm run start -w @bip/server`。

## 測試

```bash
npm test
```

會開一個暫時的伺服器，連上兩個客戶端，確認彼此都看得到對方的位置變化。另外會確認一個人可以自己進場，以及第 5 人會被拒絕。

型別檢查：

```bash
npm run typecheck
```

## 連線怎麼運作

伺服器每秒模擬 30 次，位置以伺服器為準。每個伺服器刻度最多前進一次，多送的輸入不會讓角色跑得更快。自己的角色在本機先預測，收到伺服器校正後再對齊。其他玩家用大約 100 毫秒的內插。斷線重連用的憑證只發給本人，不會出現在其他人看得到的狀態裡。

前端和伺服器共用 `shared/` 裡的訊息型別和移動計算。

## 套件

執行期沒有只支援 x86 的原生套件。`ws` 的 `bufferutil` 與 `utf-8-validate` 是可選的，這個專案不依賴它們；沒裝時 `ws` 用純 JavaScript。`tsx` 和 Vite 透過 esbuild，esbuild 有官方的 `@esbuild/linux-arm64`。

| 套件 | 用途 | ARM64 |
| --- | --- | --- |
| `three` | 前端 3D | 純 JavaScript |
| `vite` | 前端開發與打包 | 有 linux-arm64 的 esbuild 建置 |
| `ws` | 伺服器 WebSocket | 純 JavaScript |
| `tsx` | 直接跑伺服器的 TypeScript | 透過 esbuild，含 linux-arm64 |
| `typescript` | 型別檢查 | 純 JavaScript |
| `concurrently` | 一條指令同時起前端與伺服器 | 純 JavaScript |
| `rollup`（Vite 帶入） | 前端打包 | 有 `@rollup/rollup-linux-arm64-gnu` |
| `@types/three`、`@types/ws`、`@types/node` | 只做型別檢查 | 型別套件。`@types/three` 會再帶 wasm 的 `@dimforge/rapier3d-compat`，遊戲不會載入它 |

## 手機效能

畫面上只有幾十個簡單的幾何體。渲染用 Lambert、沒有陰影貼圖、沒有後處理，裝置像素比上限 1.5，角色幾何體共用。這是之後加特效時要守住的底。
