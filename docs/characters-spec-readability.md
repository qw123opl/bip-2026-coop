## 6. 小尺寸辨識

橫向大約 52 px 高。能認出的是外輪廓和一大塊顏色，不是臉。

最窄的情況是橫向胸口。碰撞直徑 0.84 對應 44.22 px，所以 1 個單位大約 52.6 px。建議任何用來分辨角色的凸出物至少伸出 0.16 個單位，大約 8 px。貼圖上的花紋不算。

三個角色的固有色沿用佔位，讓他們和沙地、天空分開。沙地是 `0xe4d5c0`（`client/src/palette.ts:6`）。天空是 `0xb7d4f0`（`client/src/palette.ts:42`）。頭髮用 `0x241c18`（`client/src/palette.ts:26`）。三個人的頭都要有一塊這個深色。頭若用淺色，會和天空 `0xb7d4f0` 太接近。

| 角色 | 輪廓 | 顏色 | 程式出處 |
| --- | --- | --- | --- |
| 岳坤 | 背後一塊高過頭的石碑（組 3 造型，寬約 0.54、高約 0.90）。右手錘。 | 背心綠 `0x6b8f4e` | `VEST`，`client/src/palette.ts:32`。腳下環也是這個色，`client/src/figures.ts:146`。 |
| 裂川 | 寬肩。髮髻。斧從身體側邊伸出至少 0.25 個單位。 | 赭色 `0x8c4a2f` | `OCHRE`，`client/src/palette.ts:24`。施法格染色也是它，`client/src/render.ts:89`。 |
| 焰璃 | 窄袍，沒有寬帽。 | 青 `0x3e8f86`，一小塊火焰橙 `0xff5a1f` | `TEAL` 與 `FIRE`，`client/src/palette.ts:28` 與 `client/src/palette.ts:16`。焰璃的環是 `0xff5a1f`，`client/src/figures.ts:146`。 |

座位色和角色色是兩件事。`PLAYER_COLORS` 是 `0x3aa0ff`、`0xff5a7a`、`0xffc14a`、`0xb388ff`（`shared/src/index.ts:108`）。註解寫這是佔位色，不是最終美術（`shared/src/index.ts:107`）。伺服器發的 `color` 是 0 到 3 的索引（`server/src/server.ts:429`）。客戶端有保存這個索引，但沒有把它乘上角色網格。`setActorRole` 不阻止兩個人選同一個角色（`shared/src/sim.ts:242`）。

建議座位色只染 `team` 材質，而且這塊布不超過輪廓的兩成。角色是誰，仍靠石碑、斧、袍和上表的三個顏色。不要把整件衣服染成座位色，否則兩個岳坤會只剩顏色、沒有形狀差，而不同角色又會被染成同一個色。
