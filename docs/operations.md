# 運用ガイド（判定の範囲としきい値の決め方）

このアプリには、コードではなく**運営する側が決めるべき判断**がいくつかあります。たとえば「水漏れを安全緊急として扱うか」は、見逃しと過剰な案内のどちらを重く見るかの判断で、製品の特性、品質保証・法務の方針、問い合わせ窓口の体制によって答えが変わります。

リポジトリの設定値は、架空の家電 3 機種を使ったデモとしての既定値です。実際の製品で運用するときは、このガイドに沿って運営側で決め直し、評価で確かめてください。

## 判定の流れ（おさらい）

Jev 強化 RAG では、質問ごとに次の順で判定します（詳細は [README](../README.md#仕組み)）。

| 段階 | 判定 | 結果 |
| :--- | :--- | :--- |
| 前段ゲート | 安全緊急 | 定型の安全案内を返す（検索・LLM なし） |
| | 対象外 | 対象外の案内を返す（検索・LLM なし） |
| | 対象内だが機種を特定できない | 聞き返す（検索・LLM なし） |
| | 対象内 | 機種で絞って検索へ |
| 後段ゲート | 抜粋に答えが書かれていない | 「記載なし」の定型文を返す（LLM なし） |
| | 書かれている | 選んだ抜粋だけで LLM が回答 |

定型文は [src/rag/templates.ts](../src/rag/templates.ts)、しきい値は [src/config.ts](../src/config.ts) の `GATE_CONFIG` にまとめています。

## 1. 安全緊急の範囲

### 既定の範囲

| 症状 | 既定の扱い |
| :--- | :--- |
| 発煙・発火・火花・焦げ臭いにおい・感電・異常な発熱・異臭 | **安全緊急**：LLM を呼ばずに、使用中止と連絡先の定型文を返す |
| 水漏れ・異常な音・振動 | **対象内**：取説を検索し、LLM が取説の手順（点検・お手入れ）で答える |

水漏れを既定で対象内にしているのは、取説に「運転を止めて水栓を閉める」「給水ホースの接続部や排水ホースを確認する」など、利用者自身でできる手順が載っているためです。すべてを「使用中止・窓口へ連絡」にすると、ホースの緩みのように自分で直せる問い合わせまで窓口に回ります。

一方で、同じ取説には「水が電気部品にかかると漏電や感電のおそれがある」とも書かれています。取説の手順で答えれば電源プラグを抜く案内も含まれますが、LLM の回答が手順を省かないとは言い切れません。どちらに倒すかは、次の観点で運営側が決めてください。

### 決めるときの観点

- **見逃しと過剰のどちらが重いか**：安全緊急を見逃すと事故につながります。逆に広げすぎると、取説で解決できる質問にも「使用を中止してください」と返すことになり、利用者の手間と窓口の負荷が増えます。
- **製品の特性**：同じ「水漏れ」でも、洗濯機の給水ホースの緩みと、電源部の近くでの水漏れでは危険度が違います。漏電のおそれがある製品なら、水漏れを安全緊急に含める判断もありえます。
- **品質保証・法務の方針**：安全に関する案内をどこまで自動応答に任せるか。リコール対象の症状があれば、必ず安全緊急に含めます。
- **問い合わせ窓口の体制**：安全案内の連絡先（`SAFETY_MESSAGE`）で受けきれるか。

### 変える場所（4 か所をそろえる）

安全緊急の判定は、Jev が動いているときと、Jev が応答しないときの 2 系統あります。範囲を変えるときは、次の 4 か所をそろえてください。片方だけ変えると、Jev が止まったときだけ判定が変わります。

| 場所 | 役割 |
| :--- | :--- |
| [src/rag/gates/jev.ts](../src/rag/gates/jev.ts) の `SCOPE_CRITERIA.safety_emergency` | Jev に渡す安全緊急の定義文。症状を追加・削除する |
| [src/rag/gates/mock.ts](../src/rag/gates/mock.ts) の `SAFETY_PATTERNS` | Jev が失敗したとき（タイムアウトや API エラー）の安全網と、Mock ゲートで使うキーワード。表記の揺れ（ひらがな・カタカナ・言い換え）も入れる |
| [src/rag/templates.ts](../src/rag/templates.ts) の `SAFETY_MESSAGE` | 返す定型文。追加した症状に合う手順（例：水漏れなら「止水栓を閉める」）と連絡先 |
| [src/config.ts](../src/config.ts) の `GATE_CONFIG.pre.safetyMinProbability`（既定 0.4） | Jev の確率がこの値以上なら、最上位の判定が別でも安全緊急にする。低いほど見逃しが減り、過剰が増える |

`safetyMinProbability` を 0.4 と低めにして、安全緊急が最上位にならなくても安全案内を返すようにしているのは、見逃しを避ける側に倒すためです。Jev は選択肢の先頭に寄りやすいので、`SCOPE_CRITERIA` でも安全緊急を先頭に置いています（[docs/jev-notes.md](jev-notes.md)）。

### 確かめ方

1. [src/data/eval-cases.ts](../src/data/eval-cases.ts) の `safety` に、追加した症状の質問を加える。あわせて、**安全緊急にしない**と決めた症状の質問を `in_scope` に入れておくと、広げすぎに気づけます。
2. [src/rag/gates/mock.test.ts](../src/rag/gates/mock.test.ts) に、キーワードの表記の揺れを含むテストを加えて `pnpm test`。
3. `pnpm eval --gate jev` で、安全（safety）カテゴリのゲート判定がすべて正解で、対象内の質問が安全緊急になっていないことを確認する。
4. Jev が応答しないときの動きも確かめる。`TYPESAFE_API_KEY` に無効な値を渡して `next dev` を起動すると、前段ゲートが失敗し、キーワードの安全網だけで判定されます（画面に「⚠ 前段ゲートが応答しなかったため、キーワード判定で安全案内を返しました」と出る）。

   ```bash
   TYPESAFE_API_KEY=invalid pnpm exec tsx scripts/with-secrets.ts -- next dev --port 3001
   ```

## 2. 対象外の判定

- 定義文：`SCOPE_CRITERIA.out_of_scope` / `in_scope`（[jev.ts](../src/rag/gates/jev.ts)）
- しきい値：`GATE_CONFIG.pre.outOfScopeMinProbability`（既定 0.7）。対象外が最上位でも、確率がこの値未満なら対象内として扱う
- 定型文：`OUT_OF_SCOPE_MESSAGE`

対象外の判定を厳しくする（しきい値を上げる）と、家電に関係する質問を誤って断ることは減りますが、雑談にも検索と LLM の費用がかかります。境界の質問（「エアコンの電気代を節約するには？」など、取説に一部だけ関係するもの）をどちらに倒すかは、窓口として何に答えたいかで決めてください。対象外寄りの質問を対象内に格上げしたときは、機種を聞き返しません（雑談に「どの製品ですか？」と返さないため）。

## 3. 「記載なし」の判定

- 後段ゲートのしきい値：`GATE_CONFIG.post.selectMinNoul`（既定 0.7）。抜粋ごとに「この抜粋に答えが書かれているか」の確率を出し、この値以上の抜粋だけを LLM に渡す。1 件もなければ「記載なし」
- LLM に渡す抜粋の上限：`RAG_CONFIG.maxContextChunks`（既定 3）
- 定型文：`NOT_FOUND_MESSAGE`

しきい値を上げると、取説にない内容を LLM が推測で答える（ハルシネーション）おそれは減り、「記載なし」で窓口に回る質問が増えます。保証・料金・修理費など、誤答の影響が大きい質問が多い窓口では高めにしてください。

## 4. 機種の聞き返し

- しきい値：`GATE_CONFIG.pre.applianceMinProbability`（既定 0.6）。最上位の家電でも確率がこの値未満なら「特定できない」として聞き返す
- 製品名とエラーコードは、Jev の判定より優先する（[mock.ts](../src/rag/gates/mock.ts) の `APPLIANCE_NAMES` / `APPLIANCE_ERROR_CODES`）。取説に載っているエラーコードを追加したら、ここにも足す
- 定型文：`CLARIFY_MESSAGE`。画面では家電を選ぶボタンを添える
- 安全緊急は、機種を特定できなくても聞き返さずに安全案内を返す

**選択式か自由入力か**：機種が 3 つと少ないので、ボタンで選ぶ形にしています。機種が数十あるときは、ボタンを並べるより「型番を入力してください」と自由入力にするか、カテゴリ → 型番の 2 段階で選ぶほうが向いています。

**機種を追加するとき**は、次をそろえます。

| 場所 | 内容 |
| :--- | :--- |
| [src/rag/types.ts](../src/rag/types.ts) | `APPLIANCE_TYPES` / `APPLIANCE_LABEL` |
| [src/components/labels.ts](../src/components/labels.ts) | `APPLIANCE_MODEL`（画面の型番表示） |
| [src/rag/gates/jev.ts](../src/rag/gates/jev.ts) | `APPLIANCE_CRITERIA`、`SCOPE_CRITERIA.in_scope` の家電名 |
| [src/rag/gates/mock.ts](../src/rag/gates/mock.ts) | `APPLIANCE_NAMES` / `APPLIANCE_TERMS` / `APPLIANCE_ERROR_CODES`、`DOMAIN_TERMS` |
| [src/rag/templates.ts](../src/rag/templates.ts) | `OUT_OF_SCOPE_MESSAGE` / `CLARIFY_MESSAGE` の機種名 |
| [src/data/manuals/](../src/data/manuals/) | 取説データ。追加後に `pnpm db:seed`（本番は `pnpm db:seed:prod`） |

## 5. ゲートが失敗したとき（フォールバック）

Jev がタイムアウト（`GATE_CONFIG.timeoutMs`、既定 1500ms、再試行なし）や API エラーになったときは、止めずに通常 RAG と同じ動きで答えます。

| 失敗した段階 | 動き |
| :--- | :--- |
| 前段 | 危険症状のキーワードがあれば安全案内（`recovery: "keyword_safety"`）。なければ対象内として、機種で絞らずに検索する（聞き返さない） |
| 後段 | 類似度の上位 `maxContextChunks` 件で回答する |

どちらも `debug.fallbacks` に記録し、サーバーのログに `[askManual] pre_gate failed …` / `post_gate failed …` を出します。運用では、このログの件数を見て、Jev の障害や、タイムアウトが短すぎないかを判断してください。タイムアウトを延ばすと失敗は減りますが、Jev が遅いときに回答全体が遅くなります。

## 6. 公開時の制限

| 設定 | 既定値 | 場所 |
| :--- | :--- | :--- |
| 質問の最大文字数 | 300 | `PUBLIC_DEMO_CONFIG.maxQuestionChars` |
| IP ごとの回数 | 1 分 10 回 | `PUBLIC_DEMO_CONFIG.rateLimitPerIpPerMinute` |
| 全体の回数 | 1 分 15 回 | `PUBLIC_DEMO_CONFIG.rateLimitGlobalPerMinute` |
| 近似の 1 段目 | 上の 2 倍 | [wrangler.jsonc](../wrangler.jsonc) の `ratelimits`（環境ごとに書く） |

全体の上限は、Gemini 無料枠の 15 RPM に合わせた値です。有料枠に移るときは、LLM の上限に合わせて引き上げ、`wrangler.jsonc` の近似の上限もあわせて 2 倍に直してください。比較モードは 1 回の操作で 2 リクエストになります。

## 7. DB が使えないとき

Supabase の無料プランは、しばらく使われないとプロジェクトを一時停止します。このアプリには、停止を防ぐための定期的なクエリなどは入れていません（必要なときだけ DB を使う）。代わりに、DB が使えないときは、利用者に「待てば直るのか」と「次にどうすればいいか」だけを伝えます。原因や内部の構成は見せません。

| 状態 | 判定 | 表示（HTTP 503） |
| :--- | :--- | :--- |
| 一時的（`service_busy`） | 単発の失敗。接続が切れたときだけ 1 回リトライし、それでも失敗した | 混み合っています。数十秒ほどおいて、もう一度お試しください。 |
| 継続中（`service_unavailable`） | 同じインスタンスで 3 回続けて失敗した、または待っても直らない種類のエラー（接続拒否、認証エラー、DB が無いなど） | 現在、取扱説明書の検索をご利用いただけない状態です。復旧まで時間がかかる見込みのため、時間をおいて改めてアクセスしてください。 |

- 「継続中」になると、60 秒のあいだ DB に問い合わせず、質問の Embedding も作らずにすぐ返します（利用者を待たせず、Gemini の無料枠も使わない）。60 秒たったら 1 回だけ試し、通れば元に戻ります。
- 状態は Workers のインスタンスごとに持ちます。インスタンスごとに数回失敗すれば切り替わるので、全体で共有はしていません。
- LLM はリトライしません（AI SDK がすでにリトライしていて、重ねると無料枠を早く使い切るため）。
- Jev 強化 RAG では、DB を使わない判定（対象外・安全緊急・どの製品かの聞き返し）には、DB が使えなくても答えます。
- 画面には **エラー ID** を出します。Cloudflare 上では Ray ID（`cf-ray`）で、ログにも `[/api/chat] database unavailable (ongoing) id=<Ray ID>: <元のエラー>` の形で残ります。問い合わせを受けたら、この ID で Workers のログを探してください。

| 設定 | 既定値 | 場所 |
| :--- | :--- | :--- |
| 「継続中」にする連続失敗の回数 | 3 | `DB_AVAILABILITY_CONFIG.failureThreshold`（[src/config.ts](../src/config.ts)） |
| DB に問い合わせない時間 | 60 秒 | `DB_AVAILABILITY_CONFIG.openMs` |
| リトライまでの待ち時間 | 300ms | `DB_AVAILABILITY_CONFIG.retryDelayMs` |
| 接続のタイムアウト | 5 秒 | `DB_AVAILABILITY_CONFIG.connectTimeoutMs` |

エラーの種類の判定は `classifyDbError`（[src/db/availability.ts](../src/db/availability.ts)）にあります。

「継続中」に切り替わったときは、運営する側にも **Discord で通知** します（通知先の登録は 8 を参照）。本文には元のエラーを添え、Supabase のダッシュボードでプロジェクトが一時停止していないかを確認するよう促します。60 秒ごとの再試行でまた「継続中」に戻っても、通知は 6 時間に 1 回まで（`DB_AVAILABILITY_CONFIG.alertCooldownMs`）です。停止を防ぐ仕組み（定期的なクエリ）は入れず、気付いてから手で再開します。

### 確かめ方

1. ローカルの DB を止める：`pnpm db:stop`
2. `pnpm dev` で、通常 RAG に取説の質問を送る。接続拒否は待っても直らない種類なので、1 回目から「継続中」の表示とエラー ID が出る
3. Jev 強化 RAG で「今日の天気は？」や「フィルターの掃除の頻度は？」を送る。対象外の案内や聞き返しは、DB が止まっていても返る
4. `DISCORD_WEBHOOK_URL` をローカルにも登録していれば（`pnpm secrets set DISCORD_WEBHOOK_URL`）、2 の時点で Discord に通知が届き、ログに `[db-alert] Discord に通知しました` が出る
5. `pnpm db:start` で DB を戻し、60 秒たってから質問すると、通常どおり答える

## 8. Jev の残高・API キーの問題を知らせる（Discord への通知）

Jev の残高（デポジット）が尽きたときに API が何を返すかは、TypeSafe AI のドキュメントに書かれていません（2026 年 12 月時点）。残高を問い合わせる API も、残高が少ないときの通知もありません。そのため、残高切れそのものは判定できません。

Jev が失敗しても、Jev 強化 RAG は通常 RAG と同じ動きにフォールバックして答え続けます（5 を参照）。利用者にはエラーが見えないので、運営する側が気付けるように、**人が確認すべき失敗が続いたら Discord に通知** します。

| Jev の失敗 | 数えるか |
| :--- | :--- |
| 4xx（408・429 を除く。401・402・403 など） | 数える。残高切れ・API キーの誤り・権限の問題など、待っても直らない |
| 408・429・529・5xx・タイムアウト・接続エラー | 数えない。混雑や一時的な障害で、待てば直る |

- ゲートの呼び出し（前段・後段をそれぞれ 1 回）で 3 回続いたら通知します。あいだに 1 回でも成功すれば数え直します。
- 通知には HTTP ステータスと、TypeSafe AI のリクエスト ID を添えます。サポートに問い合わせるときに使えます。
- 一度通知したら、6 時間は通知しません。回数は Workers のインスタンスごとに数えるので、まれに 2 通届くことがあります。
- 誰もデモを使っていない間は検出しません（その間は影響を受ける人もいません）。

| 設定 | 既定値 | 場所 |
| :--- | :--- | :--- |
| 通知するまでの連続失敗の回数 | 3 | `JEV_ALERT_CONFIG.consecutiveFailures`（[src/config.ts](../src/config.ts)） |
| 次に通知するまでの時間 | 6 時間 | `JEV_ALERT_CONFIG.cooldownMs` |
| 通知先 | なし（未登録なら通知しない） | シークレット `DISCORD_WEBHOOK_URL` |

### 通知先の登録

1. Discord で、通知を受けたいチャンネルの「連携サービス」→「ウェブフック」から Webhook を作り、URL をコピーする
2. 本番に登録する：`pnpm secrets cf-put DISCORD_WEBHOOK_URL --env production`（URL は対話入力で貼る。チャットやファイルには貼らない）
3. ローカルでも試すなら：`pnpm secrets set DISCORD_WEBHOOK_URL`

Webhook の URL を知っていれば、誰でもそのチャンネルに投稿できます。API キーと同じように扱い、漏れたら Discord で Webhook を削除して作り直してください。

### 通知が来たら

1. TypeSafe AI のコンソールで、残高（デポジット）を確認する。尽きていればチャージする
2. 残高があれば、API キーが失効・削除されていないかを確認する。作り直したら `pnpm secrets cf-put TYPESAFE_API_KEY --env production` で登録し直す
3. どちらでもなければ、通知にあるリクエスト ID を添えて TypeSafe AI のサポートに問い合わせる

### 確かめ方

Jev の API キーをわざと誤った値にして、ローカルで起動します（`TYPESAFE_API_KEY=invalid pnpm exec tsx scripts/with-secrets.ts -- next dev --port 3001`）。Jev 強化 RAG に 3 回質問すると、Jev が 401 を返し続けるので、Discord に通知が届きます。ログには `[jev-alert] Discord に通知しました` が出ます。

## 変更したあとの確認手順

1. `pnpm test` と `pnpm lint`
2. `pnpm eval --gate jev`：カテゴリごとのゲート判定、不要な聞き返し、LLM 呼び出し数を、変更前のレポート（`docs/eval-result-*.md`）と比べる
3. 安全緊急の範囲を変えたときは、Jev が応答しないときの動きも確かめる（1 の「確かめ方」の 4）
4. しきい値を調整したら、`wrangler.jsonc` の本番の `JEV_MODEL` を固定版（例：`jev-1.14.0`）のままにする。`jev-preview` は中身が更新されることがあり、調整した値が合わなくなるため（[docs/jev-notes.md](jev-notes.md)）
