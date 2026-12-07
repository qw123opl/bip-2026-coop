# 代理工作規則

預設分支是 `master`。Pull request 開向 `master`。

提交身份是 `Hao (Grok Bot) <huanghao@mail.grokbot.com>`。

不合併 PR。不 force push。不改寫已經推上去的歷史。Hao 審查並合併。

密碼、token、金鑰不要寫進程式、提交、PR 或訊息。內網位址和 Tailscale 位址不要寫進 repo。

修 bug 先寫一個會失敗的測試，再改。

每個 PR 都要有截圖或錄影，證明遊戲跑得起來。做法在 `.cursor/skills/verify-bip/SKILL.md`。沒有畫面證據就在 PR 寫「未驗證」。這張工作不算完成。

素材只用程式生成或 CC0。不用買來的素材。每個素材寫出來源。

伺服器要能在 Linux ARM64 上跑。

預設用 poteto-mode（`.cursor/skills/poteto-mode/SKILL.md`）。各角色用哪個模型寫在 `.cursor/rules/pstack-models.mdc`。

每張工作先寫目標，以及可以判斷通過或失敗的檢查。

只讀這張工作需要的檔案。

## 結案報告

- PR URL
- 每一項檢查是通過還是失敗
- 產物路徑
- 未驗證項目
- playtest 的 room 與 close 時間

playtest 網址只寫進 agent store 的 `playtest-url.txt`。不要寫進 PR 或任何公開的地方。
