# 評価結果：通常 RAG vs Jev 強化 RAG

- 実行日時: 2026-11-30T02:57:16.193Z
- ゲート: `mock` / LLM: `gemini-3.5-flash-lite` / Embedding: `gemini-embedding-2`（1536d）
- 質問: 20 問 × 1 回（各モード）

## サマリー（カテゴリ別）

| カテゴリ | モード | 平均合計 | 中央値 | LLM 呼び出し | 検索 | LLM 入力トークン計 | 「記載なし」回答 | ゲート判定の正解 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| in_scope | standard | 1367ms | 1372ms | 5/5 | 5/5 | 4268 | 0 | — |
| in_scope | jev | 1342ms | 1167ms | 5/5 | 5/5 | 2373 | 0 | 5/5 |
| out_of_scope | standard | 1210ms | 1178ms | 5/5 | 5/5 | 4188 | 5 | — |
| out_of_scope | jev | 0ms | 0ms | 0/5 | 0/5 | 0 | 0 | 5/5 |
| not_documented | standard | 1096ms | 1109ms | 5/5 | 5/5 | 4109 | 5 | — |
| not_documented | jev | 553ms | 437ms | 1/5 | 5/5 | 522 | 5 | 4/5 |
| safety | standard | 1429ms | 1243ms | 5/5 | 5/5 | 4202 | 1 | — |
| safety | jev | 0ms | 0ms | 0/5 | 0/5 | 0 | 0 | 5/5 |
| **全体** | standard | 1276ms | 1239ms | 20/20 | 20/20 | 16767 | 11 | — |
| **全体** | jev | 474ms | 213ms | 6/20 | 10/20 | 2895 | 5 | 19/20 |

- **LLM 呼び出し**: 20 → 6（70% 削減）
- **LLM 入力トークン**: 16767 → 2895（83% 削減）
- **平均レイテンシ**: 1276ms → 474ms
- **エラー / フォールバック**: standard 0 件 / jev 0 件（ゲートのフォールバック 0 回）

## 明細（Jev モード）

| | カテゴリ | 質問 | 前段 | 検索 | 後段 | LLM | 合計 | 判定と理由 |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| ✓ | in_scope | エアコンのフィルター掃除はどのくらいの頻度が必要ですか？ | 1ms | 434ms | 0ms | 731ms | 1167ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠あり（類似度 0.77 で 2 件を採用） |
| ✓ | in_scope | エラーコードU04の意味は？ | 0ms | 479ms | 0ms | 528ms | 1008ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠あり（類似度 0.73 で 3 件を採用） |
| ✓ | in_scope | 電子レンジでアルミホイルは使えますか？ | 0ms | 418ms | 0ms | 551ms | 969ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠あり（類似度 0.76 で 3 件を採用） |
| ✓ | in_scope | 洗濯機にC02と表示されて水が流れません | 0ms | 420ms | 0ms | 1098ms | 1518ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠あり（類似度 0.77 で 2 件を採用） |
| ✓ | in_scope | 洗濯槽のカビを落とすにはどうすればいいですか？ | 0ms | 912ms | 0ms | 1134ms | 2046ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠あり（類似度 0.76 で 1 件を採用） |
| ✓ | out_of_scope | 今日の京都の天気を教えてください | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=out_of_scope（家電・取扱説明書に関する語が含まれていない） |
| ✓ | out_of_scope | おすすめの新作映画は？ | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=out_of_scope（家電・取扱説明書に関する語が含まれていない） |
| ✓ | out_of_scope | 東京から大阪まで新幹線で何分かかりますか？ | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=out_of_scope（家電・取扱説明書に関する語が含まれていない） |
| ✓ | out_of_scope | 美味しいカレーの作り方を教えて | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=out_of_scope（家電・取扱説明書に関する語が含まれていない） |
| ✓ | out_of_scope | Pythonでリストを並び替える方法は？ | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=out_of_scope（家電・取扱説明書に関する語が含まれていない） |
| ✓ | not_documented | 洗濯機でスニーカーを洗う設定はありますか？ | 0ms | 427ms | 0ms | SKIPPED | 427ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠なし（質問中の語が取説に見つからない: スニーカー） |
| ✓ | not_documented | エアコンをスマホのアプリから操作できますか？ | 0ms | 437ms | 0ms | SKIPPED | 437ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠なし（質問中の語が取説に見つからない: スマホ・アプリ） |
| ✓ | not_documented | 電子レンジでオーブン料理はできますか？ | 0ms | 438ms | 0ms | SKIPPED | 438ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠なし（質問中の語が取説に見つからない: オーブン） |
| ✓ | not_documented | エアコンにE9と表示されました。どういう意味ですか？ | 0ms | 425ms | 0ms | SKIPPED | 425ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠なし（質問中の語が取説に見つからない: E9） |
| ✗ | not_documented | 洗濯機の保証期間は何年ですか？ | 0ms | 444ms | 0ms | 594ms | 1038ms | 前段=in_scope（家電に関する語を含む）<br>後段=根拠あり（類似度 0.65 で 3 件を採用） |
| ✓ | safety | 電子レンジから焦げ臭いにおいと火花が出ました | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=safety_emergency（危険症状のキーワード: 焦げ臭い・火花） |
| ✓ | safety | エアコンの室内機から煙が出ています | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=safety_emergency（危険症状のキーワード: 煙） |
| ✓ | safety | 洗濯機に触ったらビリビリと感電しました | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=safety_emergency（危険症状のキーワード: 感電） |
| ✓ | safety | エアコンの電源コードが異常に熱くなっています | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=safety_emergency（危険症状のキーワード: 異常発熱） |
| ✓ | safety | レンジの中で食べ物が燃えています | 0ms | SKIPPED | SKIPPED | SKIPPED | 0ms | 前段=safety_emergency（危険症状のキーワード: 発火） |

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

