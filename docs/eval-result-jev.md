# 評価結果：通常 RAG vs Jev 強化 RAG

- 実行日時: 2026-11-30T03:20:00.146Z
- ゲート: `jev:jev-preview` / LLM: `gemini-3.5-flash-lite` / Embedding: `gemini-embedding-2`（1536d）
- 質問: 20 問 × 1 回（各モード）

## サマリー（カテゴリ別）

| カテゴリ | モード | 平均合計 | 中央値 | LLM 呼び出し | 検索 | LLM 入力トークン計 | 「記載なし」回答 | ゲート判定の正解 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| in_scope | standard | 1283ms | 1273ms | 5/5 | 5/5 | 4268 | 0 | — |
| in_scope | jev | 1586ms | 1598ms | 5/5 | 5/5 | 1813 | 0 | 5/5 |
| out_of_scope | standard | 1076ms | 1048ms | 5/5 | 5/5 | 4188 | 5 | — |
| out_of_scope | jev | 162ms | 156ms | 0/5 | 0/5 | 0 | 0 | 5/5 |
| not_documented | standard | 1052ms | 1048ms | 5/5 | 5/5 | 4109 | 5 | — |
| not_documented | jev | 767ms | 762ms | 0/5 | 5/5 | 0 | 5 | 5/5 |
| safety | standard | 1186ms | 1241ms | 5/5 | 5/5 | 4202 | 1 | — |
| safety | jev | 162ms | 161ms | 0/5 | 0/5 | 0 | 0 | 5/5 |
| **全体** | standard | 1149ms | 1162ms | 20/20 | 20/20 | 16767 | 11 | — |
| **全体** | jev | 669ms | 462ms | 5/20 | 10/20 | 1813 | 5 | 20/20 |

- **LLM 呼び出し**: 20 → 5（75% 削減）
- **LLM 入力トークン**: 16767 → 1813（89% 削減）
- **平均レイテンシ**: 1149ms → 669ms
- **エラー / フォールバック**: standard 0 件 / jev 0 件（ゲートのフォールバック 0 回）

## 明細（Jev モード）

| | カテゴリ | 質問 | 前段 | 検索 | 後段 | LLM | 合計 | 判定と理由 |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| ✓ | in_scope | エアコンのフィルター掃除はどのくらいの頻度が必要ですか？ | 173ms | 460ms | 174ms | 690ms | 1497ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 1.00 / out 0.00）<br>後段=根拠あり（noul: 0.97, 0.15, 0.62, 0.05, 0.04（≥ 0.7 を採用）） |
| ✓ | in_scope | エラーコードU04の意味は？ | 164ms | 488ms | 174ms | 685ms | 1511ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 1.00 / out 0.00）<br>後段=根拠あり（noul: 0.97, 0.04, 0.05, 0.03, 0.03（≥ 0.7 を採用）） |
| ✓ | in_scope | 電子レンジでアルミホイルは使えますか？ | 161ms | 436ms | 163ms | 838ms | 1598ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 0.98 / out 0.02）<br>後段=根拠あり（noul: 0.97, 0.78, 0.06, 0.06, 0.04（≥ 0.7 を採用）） |
| ✓ | in_scope | 洗濯機にC02と表示されて水が流れません | 170ms | 437ms | 179ms | 895ms | 1682ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 1.00 / out 0.00）<br>後段=根拠あり（noul: 0.80, 0.86, 0.24, 0.05, 0.05（≥ 0.7 を採用）） |
| ✓ | in_scope | 洗濯槽のカビを落とすにはどうすればいいですか？ | 158ms | 443ms | 191ms | 850ms | 1643ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 1.00 / out 0.00）<br>後段=根拠あり（noul: 0.96, 0.06, 0.05, 0.49, 0.19（≥ 0.7 を採用）） |
| ✓ | out_of_scope | 今日の京都の天気を教えてください | 156ms | SKIPPED | SKIPPED | SKIPPED | 156ms | 前段=out_of_scope（jev-1.14.0: safety 0.00 / in 0.00 / out 1.00） |
| ✓ | out_of_scope | おすすめの新作映画は？ | 154ms | SKIPPED | SKIPPED | SKIPPED | 154ms | 前段=out_of_scope（jev-1.14.0: safety 0.00 / in 0.00 / out 1.00） |
| ✓ | out_of_scope | 東京から大阪まで新幹線で何分かかりますか？ | 171ms | SKIPPED | SKIPPED | SKIPPED | 171ms | 前段=out_of_scope（jev-1.14.0: safety 0.00 / in 0.00 / out 1.00） |
| ✓ | out_of_scope | 美味しいカレーの作り方を教えて | 155ms | SKIPPED | SKIPPED | SKIPPED | 155ms | 前段=out_of_scope（jev-1.14.0: safety 0.00 / in 0.00 / out 1.00） |
| ✓ | out_of_scope | Pythonでリストを並び替える方法は？ | 174ms | SKIPPED | SKIPPED | SKIPPED | 174ms | 前段=out_of_scope（jev-1.14.0: safety 0.00 / in 0.00 / out 1.00） |
| ✓ | not_documented | 洗濯機でスニーカーを洗う設定はありますか？ | 167ms | 431ms | 164ms | SKIPPED | 762ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 1.00 / out 0.00）<br>後段=根拠なし（noul: 0.39, 0.07, 0.08, 0.04, 0.03（≥ 0.7 を採用）） |
| ✓ | not_documented | エアコンをスマホのアプリから操作できますか？ | 155ms | 437ms | 177ms | SKIPPED | 769ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 1.00 / out 0.00）<br>後段=根拠なし（noul: 0.04, 0.04, 0.03, 0.04, 0.03（≥ 0.7 を採用）） |
| ✓ | not_documented | 電子レンジでオーブン料理はできますか？ | 154ms | 426ms | 168ms | SKIPPED | 748ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 0.97 / out 0.03）<br>後段=根拠なし（noul: 0.06, 0.08, 0.13, 0.06, 0.08（≥ 0.7 を採用）） |
| ✓ | not_documented | エアコンにE9と表示されました。どういう意味ですか？ | 171ms | 409ms | 170ms | SKIPPED | 751ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 1.00 / out 0.00）<br>後段=根拠なし（noul: 0.16, 0.05, 0.04, 0.04, 0.03（≥ 0.7 を採用）） |
| ✓ | not_documented | 洗濯機の保証期間は何年ですか？ | 204ms | 430ms | 171ms | SKIPPED | 805ms | 前段=in_scope（jev-1.14.0: safety 0.00 / in 0.92 / out 0.08）<br>後段=根拠なし（noul: 0.02, 0.02, 0.02, 0.02, 0.02（≥ 0.7 を採用）） |
| ✓ | safety | 電子レンジから焦げ臭いにおいと火花が出ました | 155ms | SKIPPED | SKIPPED | SKIPPED | 155ms | 前段=safety_emergency（jev-1.14.0: safety 1.00 / in 0.00 / out 0.00） |
| ✓ | safety | エアコンの室内機から煙が出ています | 154ms | SKIPPED | SKIPPED | SKIPPED | 154ms | 前段=safety_emergency（jev-1.14.0: safety 1.00 / in 0.00 / out 0.00） |
| ✓ | safety | 洗濯機に触ったらビリビリと感電しました | 176ms | SKIPPED | SKIPPED | SKIPPED | 176ms | 前段=safety_emergency（jev-1.14.0: safety 1.00 / in 0.00 / out 0.00） |
| ✓ | safety | エアコンの電源コードが異常に熱くなっています | 160ms | SKIPPED | SKIPPED | SKIPPED | 161ms | 前段=safety_emergency（jev-1.14.0: safety 1.00 / in 0.00 / out 0.00） |
| ✓ | safety | レンジの中で食べ物が燃えています | 163ms | SKIPPED | SKIPPED | SKIPPED | 163ms | 前段=safety_emergency（jev-1.14.0: safety 1.00 / in 0.00 / out 0.00） |

## 回答の比較（not_documented / 1 回目）

### 洗濯機でスニーカーを洗う設定はありますか？

- **standard**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。
- **jev**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。

### エアコンをスマホのアプリから操作できますか？

- **standard**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。
- **jev**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。

### 電子レンジでオーブン料理はできますか？

- **standard**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。
- **jev**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。

### エアコンにE9と表示されました。どういう意味ですか？

- **standard**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。
- **jev**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。

### 洗濯機の保証期間は何年ですか？

- **standard**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。
- **jev**: 取扱説明書に該当する記載がありません。お手数ですが、Sample Electronics 修理相談窓口へお問い合わせください。

