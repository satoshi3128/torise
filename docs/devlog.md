# 開発ログ：家電取説 RAG × Jev（企画からデプロイまで）

Zenn の記事シリーズ用の素材として、企画から本番公開までの判断と試行錯誤を時系列で残す。
各項目は「起きたこと → 原因 → 対策 → 学び」で書く。数値は実測値。

---

## 0. 企画
- **テーマ**：家電の取扱説明書に答える RAG。架空メーカー「Sample Electronics」のエアコン・電子レンジ・洗濯機。
- **見せたいこと**：すべての質問を LLM に送らないこと。判断モデル **Jev（TypeSafe AI）** を RAG の前段・後段に「ゲート」として置き、速く・安く・ハルシネーションを抑える。
  - 前段：対象外の質問と危険な症状を、検索や LLM の前に振り分ける。
  - 後段：検索したチャンクに答えが書かれているかを判定し、無ければ LLM を呼ばずに「記載なし」と返す。
- **比較できる UI**：同じ質問を通常の RAG と並べ、ステップごとの処理時間と SKIPPED を表示する。
- 仕様書は docs/spec.md。パイプラインが Jev に依存しすぎないよう、最初から `DecisionGate` インターフェースと Mock 実装を用意する方針にした。

## 1. ローカル環境：WSL containers（wslc）で Supabase の Postgres
- **起きたこと**：ローカル DB は Supabase のコンテナにしたかったが、Docker Desktop は入れず、Windows 標準の WSL containers（`wslc`）を使ってみた。
- **問題**：wslc には Docker Compose も Docker ソケット互換も無い。そのため Supabase CLI（`supabase start`）が使えない。
- **対策**：本番の Supabase と同じ `supabase/postgres` イメージを単体のコンテナで起動する。起動・停止・psql 接続は PowerShell スクリプト（`scripts/db.ps1`）にまとめた。
- **学び**：pgvector が `extensions` スキーマに入り、`search_path` に `extensions` が含まれているなど、本番と同じ前提でローカル開発できる。Studio や Auth は無いが、この用途には不要だった。

## 2. Jev の調査
- 公式ドキュメント（docs.typesafe.ai）で、API キーの環境変数名（`TYPESAFE_API_KEY`）、SDK（`@typesafe-ai/sdk`）、モデル ID を確認した。`jev-preview` も `jev-latest` も `jev-1.14.0` を指していた。
- **SDK の既定値**：タイムアウト 10 秒、リトライ 2 回。ゲートの目的は高速化なので、**1.5 秒で打ち切り、リトライせず、通常の RAG にフォールバック**する設定にした。
- **質問の形**：前段は `choice` を 1 回。後段はチャンクごとの `noul` を並列に投げる。
  - Jev は間接参照が苦手（公式の「jaggedness」のページ）なので、「3 番目のチャンク」のように番号で指させず、1 リクエストに 1 チャンクだけを渡した。
  - 選択肢の順番が判定に影響することがある（先頭の選択肢に寄りやすい）ので、取りこぼしが危険な `safety_emergency` を先頭に置いた。

## 3. シークレット管理：OS キーチェーン × Cloudflare
- 自分で作ったガイド（OS キーチェーンと Cloudflare を組み合わせたセキュアな開発・運用手法）を、Next.js + OpenNext の構成に組み込んだ。
- **ローカル**：`@napi-rs/keyring` で OS のキーチェーン（Windows では資格情報マネージャー）を読み、`scripts/with-secrets.ts` が**子プロセスの環境変数**として値を渡す。
  - ガイドの方式 A（`--var` で引数に渡す）は、プロセス一覧から値が見えてしまう。方式 B（`/dev/shm` に一時ファイルを置く）は Linux 限定。環境変数で渡す方法なら、どちらの問題も無い。
- **平文の検出**：`.env*` や `.dev.vars*` にシークレットの値が書かれていたら、起動を拒否する。`wrangler.jsonc` の `vars` にシークレットが紛れていないかと、`secrets.required` の宣言漏れも、`pnpm secrets check`（CI でも実行）で検査する。
- **wrangler の挙動の発見**：`secrets.required` を宣言すると、`wrangler dev` は `.dev.vars` が無い場合に `process.env` からシークレットを読む。デプロイ時には、宣言したシークレットが登録済みかも確認する。
- **ハマりどころ**：Git Bash で `node -e` に複数行のコードを渡すと、何も出力されなかった（引用符の扱いの問題）。PowerShell からは動いた。

## 4. デプロイ先：OpenNext on Cloudflare Workers（Windows で動かすまで）
- **起きたこと 1**：Windows 上で `opennextjs-cloudflare build` を実行すると、`Access is denied` と `styled-jsx` の解決失敗で止まった。
  - **原因**：pnpm 既定のシンボリックリンク型の `node_modules` を、`.open-next` にコピーできない。
  - **対策**：自分の別プロジェクト（bar-tab-roulette）の `.npmrc` で使っていた `node-linker=hoisted` を流用したら通った。
- **起きたこと 2**：ビルドは通ったのに、プレビューが 500 になった。
  - **原因**：Next 16 の雛形で既定オンの `cacheComponents` / `partialPrefetching`。Workers 上ではリクエストが止まったまま返らない（Next 自身も「setTimeout の実装の違いで動作を保証できない」と警告を出す）。
  - **失敗した対処**：エラーに出ていた互換性フラグ（`no_handle_cross_request_promise_resolution`）を無効にしたら、ランタイムがクラッシュした。
  - **対策**：Cache Components を無効化した。チャット UI は動的なページが中心なので影響は無い。
- **ハマりどころ**：Windows では、`timeout` で止めたつもりの workerd や next dev のプロセスが残り、次のプレビューが別のポートで起動していた。古いプロセスの 500 を見て、原因を取り違えかけた。

## 5. LLM：OpenAI から Gemini の無料枠へ
- ポートフォリオとして無料で運用するため、Google AI Studio（Gemini API）の無料枠に切り替えた。
- **モデル選定**：`gemini-2.5-flash` / `gemini-2.5-pro` は切り替えた翌日（2026-12-01）に提供終了予定だった。安定版で無料の `gemini-3.5-flash-lite` を選んだ。Embedding は `gemini-embedding-2` を 1536 次元で使う（既定以外の次元でも自動で正規化される）。
- **`gemini-embedding-2` の注意点**：
  - `task_type` を指定できない。代わりに入力の先頭に `task: search result | query: …`（質問）や `title: … | text: …`（文書）を付ける。
  - 1 リクエストに複数の文を入れると、全体で 1 つのベクトルになる。AI SDK の `embedMany` は `batchEmbedContents` を使うので、チャンクごとに 1 ベクトルになる。
- **無料枠の上限（実測）**：生成は **15 RPM**。公開ドキュメントには数値が無く、評価の途中で 429 が出て分かった。
- 無料枠では入力が Google の製品改善に使われるので、画面に「個人情報を入力しないで」と表示した。

## 6. データと検索
- 3 機種 × 12〜13 チャンク（計 38）を、架空の取説として作った。「記載なし」を試すため、スニーカー洗い・スマホアプリ連携・オーブン機能・保証期間などは、**意図的に書かなかった**。
- チャンク ID はキーから作る UUID v5 にして、シードを何度実行しても同じ結果になるようにした。
- 代表的な 12 問で、期待したチャンクが検索の上位 3 件に入るかを確認した（12/12、うち 11 問は 1 位）。

## 7. ゲートの実装と評価
- **Mock ゲート**：前段はキーワード、後段は類似度に加えて「質問中のカタカナ語やエラーコードが、チャンクに出てくるか」で判定する。
- **評価**（20 問、4 カテゴリ）：

  | | 通常 RAG | Mock ゲート | Jev ゲート |
  | :--- | ---: | ---: | ---: |
  | 判定の正解 | — | 19/20 | **20/20** |
  | LLM 呼び出し | 20 | 6 | **5** |
  | LLM 入力トークン | 16,767 | 2,895 | **1,813** |
  | 平均レイテンシ | 1,149ms | 474ms | 669ms |

  - Mock は「保証期間は何年？」を見抜けなかった（カタカナ語もエラーコードも含まないため）。Jev は後段のすべてのチャンクで、答えが書かれている確率を 0.02 と判定した。
  - **正直な結果**：対象内の質問では、ゲート 2 回分（約 340ms）が加わるので、通常 RAG より遅い。代わりに、LLM に渡すチャンクは 5 件から 1〜2 件に減る。
- **評価 CLI**：Gemini の 15 RPM に合わせ、LLM を呼んだあとは間隔を空ける。待ち時間は計測値に含めない。
- **前段が失敗すると、危険症状にも LLM が答えていた**（Zenn 記事への読者コメントで指摘）：
  - **原因**：前段ゲートがタイムアウトやエラーで失敗したときは、in_scope として検索・LLM に進めていた。普段は Jev が safety_emergency と判定し、パイプラインが決まった安全案内を返すので、失敗したときだけ動きが変わる。
  - **対策**：前段の失敗時は、Mock と同じキーワード判定（`detectSafetyEmergency`）を通す。危険症状に当たれば検索・後段・LLM を飛ばして安全案内を返し、`debug.fallbacks` に `recovery: "keyword_safety"` を記録する。評価レポートにもその回数を出す。
  - **レビューで追加**：キーワードが唯一の安全網になるので、ひらがな・カタカナの揺れ（びりびり、ひばな、コゲ臭い）や「炎」「異臭」も拾うよう広げた。評価では、前段が失敗した回はキーワードで救えても Jev の正解に数えない。画面には「キーワード判定で安全案内を返しました」と表示する。

## 8. Workers のランタイムでハマったこと
- **シークレットが渡らない**：`opennextjs-cloudflare preview` は、wrangler を `CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false` 付きで起動するため、`process.env` のシークレットがワーカーに届かない。静的なトップページだけ確認して「動いた」と判断していたので、気付くのが遅れた。`wrangler dev` を直接起動する形に変えた。
- **DB 接続**：Workers では、リクエストをまたいで `pg` の Pool を使い回せない。そこで、リクエストごとに接続して閉じる `withDb()` を作った。
- **LLM の生成が 8 秒に**：DB 接続を閉じる処理を `ctx.waitUntil(client.end())` で裏側に回すと、後続の Gemini 呼び出しが毎回 8 秒台になった。
  - 素の `fetch` で測ると 0.5 秒だったので、AI SDK のせいではない。
  - 閉じ終わるのを `await` するようにしたら 0.67 秒に戻った。
- **ログに残るエラー**：`pg-cloudflare` 1.4.1 は、接続を閉じたあとに「This socket has been closed」という未処理のエラーを出す。応答には影響しない。

## 9. Supabase：個人開発用プロジェクトを複数のアプリで共有する
- 無料プランは、同時に動かせるプロジェクトが 2 つまで。アクセスが無いと自動で停止される。そこで、個人開発用のプロジェクト（`personal-dev`）を 1 つ作り、**アプリごとにスキーマと DB ユーザーを分ける**ことにした。
- **ハマりどころ**：`drizzle-kit migrate` は毎回 `CREATE SCHEMA IF NOT EXISTS` を実行する。Postgres は、スキーマがすでにあっても、データベースでの作成権限を確認する（ローカルで再現して確認）。
- **対策**：ユーザーを 2 つに分けた。
  - `torise_owner`：スキーマの所有者。マイグレーションとデータ投入に使う。接続文字列はローカルのキーチェーンだけに置く。
  - `torise_app`：本番アプリ用。権限は SELECT だけ。接続文字列は Cloudflare に置く。
  - マイグレーション履歴も `torise` スキーマに置き、`torise_app` からは読めないようにした。RLS も多層防御として有効にした。
- **検証**：本番に流す前に、ローカルの Supabase コンテナに検証用の DB を作り、同じ SQL を実行した。`torise_app` で削除・追加・テーブル作成・スキーマ作成・履歴の閲覧が、すべて拒否されることを確認した。
- Supabase の `postgres` ユーザーはスーパーユーザーではない。そのため、作ったユーザーに `SET ROLE` するには、`GRANT <role> TO postgres` が必要だった。

## 10. シークレットの入力ミスと、その対策
- **ミス 1**：接続文字列のパスワードの部分に、`<OWNER_PASSWORD>` をそのまま入れていた。
- **ミス 2**：貼り付け時の制御コード（bracketed paste の `ESC[200~`）が、非表示入力に混ざって保存されていた。
  - 値そのものは表示せず、「構造」だけを表示する診断スクリプトで原因を特定した。英数字を伏せ、パスワードは長さと文字の種類だけを出した。
  - **対策**：入力処理がエスケープシーケンスを読み飛ばすようにした。保存の前に、プレースホルダーの残り・空白・URL として読めない値を検出して拒否する。
- **ミス 3**：確認のために貼った SQL に、実際のパスワードが入っていた。漏れたものとして扱い、すぐに付け直した。SQL Editor のタブが自動でスニペットとして保存されている点にも注意が必要だった。
- **学び**：人が手で入力する経路こそ、検証と「値を出さない診断」が要る。

## 11. GitHub での公開と Workers Builds
- public リポジトリにする前に、履歴全体を検査した（API キーの形式、パスワード付きの接続文字列、DB パスワードと同じ形式の 16 進数）。GitHub の secret scanning と push protection が有効であることも確認した。
- デプロイは、bar-tab-roulette（Pages）と同じく GitHub 連携にした。Workers では **Workers Builds** を使う。
  - Worker 名が `torise-production`、設定の名前が `torise` でも、`<name>-<env>` の形なので名前の照合は通る。
  - プレビュービルドはオフにした。プレビューは本番の Worker の別バージョンとして作られ、本番の Secret を使ってしまうため。
- **CI の失敗**：`LayoutProps` は Next が開発時やビルド時に自動で作る型で、まっさらな CI の環境には無い。型チェックの前に `next typegen` を実行するようにした。

## 12. 本番で起きたこと
- **DB につながらない**：本番では `Connection terminated unexpectedly`。ローカルの workerd では `TLS handshake failed: invalid peer certificate: UnknownIssuer` と出た。
  - **原因**：Workers の TCP ソケットは TLS の証明書を必ず検証し、Supabase 独自の認証局の証明書を拒否する。`pg` の `rejectUnauthorized: false` はこの検証には効かない。
  - **対策**：**Hyperdrive を必須に**した。Supabase との TLS・接続プール・クエリのキャッシュは Hyperdrive が担い、Worker は Hyperdrive につなぐだけにする。
- **Workers Builds のデプロイが失敗**：`wrangler deploy` は、OpenNext のプロジェクトでは `opennextjs-cloudflare deploy` に処理を任せる。その中の `getPlatformProxy` が Hyperdrive をローカルで再現しようとして、ローカルの接続先が無いため止まった。`localConnectionString` を設定して解消した（ローカルで再現してから修正）。
- **回数制限が効かない**：1 分 10 回の設定で、25 回連続で通った。
  - **原因**：Workers の Rate Limiting バインディングは、データセンターごと・近似で数える仕様（公式ドキュメントに明記）。ローカルではプロセスが 1 つなので、ちょうど 10 回で止まっていた。
  - **対策**：**2 段構え**にした。1 段目のバインディングは上限を 2 倍にして、大量アクセスを止める粗い歯止めにする。2 段目の **Durable Object** で、全リクエストをスライディングウィンドウ方式で厳密に数える。
    - IP アドレスはそのまま保存しない。オブジェクト内で生成したソルトでハッシュ化する。
    - 古い記録は Alarm で削除する。
    - Durable Object が失敗したときは、1 段目の結果だけで通す（デモを止めない）。
- **厳密な制限も効かなかった**：Durable Object を加えてデプロイしても、本番では 12 回連続で通った。
  - **原因**：`durable_objects` は、wrangler の環境（`env.production`）に**引き継がれない**設定だった。本番の Worker には `CHAT_LIMITER` のバインディングが無く、2 段目が黙って飛ばされていた。wrangler は警告を出していたが、Workers Builds のログでは見落としやすい。設定スキーマの説明文に特定の文言があるかで「引き継がれる」と判断していたのも誤りだった。
  - **対策**：各 env に `durable_objects` を書いた。さらに `pnpm secrets check`（CI でも実行）に「引き継がれない設定（`durable_objects` / `ratelimits`）が、各 env にトップレベルと同じ名前で書かれているか」の検査を加えた。Workers 上でバインディングが無いときは、エラーログを出すようにした。
  - **学び**：「設定が無いときは黙って通す」フォールバックは、設定漏れを隠す。フォールバックするときは必ずログに残し、設定は CI で検査する。
  - **本番での確認**：同じ IP から 12 回連続で送ると、1〜10 回目は 200、11 回目から 429（`Retry-After: 51`、「51 秒ほど待ってからお試しください」）。制限の枠が空いたあとの対象内の質問は、前段 48ms・検索 513ms・後段 66ms・LLM 897ms（合計 1,524ms）で正常に回答。
- **本番の実測**：Jev ゲートは 40〜84ms。Hyperdrive 経由の検索は 470〜740ms（Embedding の作成を含む）。対象外と危険症状は 59〜83ms で返る。

---

## 記事化（2026-12-04）
- 本編 1 本を Zenn で公開した：[すべての質問を LLM に送らない RAG：Jev を判断ゲートにする](https://zenn.dev/megrou/articles/torise-jev-rag-gate)
- 「AI で短時間で作った」系の記事が多いことを踏まえ、4 回のシリーズはやめて、本編 1 本で完結させた。Claude Code と約 2 日で作ったことと、時間を使ったのは Workers 特有の問題だったことを本編に書いた。
- 技術編（Hyperdrive、厳密な回数制限、シークレット管理、Windows での OpenNext）は、番号なしの独立した記事として、時間があるときに書く。

## 記事シリーズの構成案（2〜5 回）※当初案。上記のとおり本編 1 本＋技術編に変更
1. **企画と設計**：判断ゲートのアイデア、Jev の使い方（choice / noul、間接参照と選択肢の順番の注意）、`DecisionGate` による抽象化、評価の設計（0〜2、7）
2. **RAG の実装と評価**：Gemini 無料枠、`gemini-embedding-2` のクセ、架空の取説データ、Mock と Jev の比較、「対象内では遅くなる」という正直な結果（5〜7）
3. **シークレット管理**：OS キーチェーン × Cloudflare、`with-secrets` ラッパー、平文の検出、入力ミスへの対策、漏れたときの付け直し（3、10）
4. **Cloudflare Workers で動かす**：OpenNext を Windows で動かすまで、Workers のランタイムの落とし穴（シークレット、接続の後始末、TLS と Hyperdrive）、Workers Builds（4、8、11、12）
5. **共有 Supabase と、厳密な回数制限**：スキーマとロールの分離、最小権限の検証、Rate Limiting の近似と Durable Object（9、12）

2〜3 回にまとめる場合は、「1+2」「3+4」「5」に統合する。
