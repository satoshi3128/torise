/**
 * シークレット管理 CLI。`pnpm secrets <command>`
 *
 *   set <KEY>       [--profile p]   値を非表示で入力して OS キーチェーンへ保存（シェル履歴や引数に残らない）
 *   list            [--profile p]   登録状況を表示（値は表示しない）
 *   delete <KEY>    [--profile p]   キーチェーンから削除
 *   check                           平文シークレットの混入と wrangler.jsonc の宣言漏れを検査（CI 向け）
 *   cf-put <KEY> --env <staging|production>
 *                                   Cloudflare Workers の Secret へ登録（wrangler の対話入力を使う）
 *
 * ローテーションの手順: 外部サービスで新しい鍵を発行 → `secrets cf-put`（本番/ステージング）と
 * `secrets set`（ローカル）を両方更新 → 古い鍵を失効させる
 */
import { spawnSync } from "node:child_process";
import { SECRET_KEYS, type SecretKey } from "../src/env";
import { findPlaintextSecrets } from "./lib/plaintext-guard";
import { validateSecret } from "./lib/validate-secret";

// キーチェーン（ネイティブモジュール）は使うコマンドのときだけ読み込む（CI の `secrets check` では不要）
const keychain = () => import("./lib/keychain");

const CF_ENVS = ["staging", "production"] as const;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

function requireKey(key: string | undefined): SecretKey {
  if (!key || !(SECRET_KEYS as readonly string[]).includes(key)) {
    throw new Error(`KEY は次のいずれかを指定してください: ${SECRET_KEYS.join(", ")}`);
  }
  return key as SecretKey;
}

/** 入力を画面に表示せずに 1 行読み込む */
function readHidden(prompt: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    // パイプ入力（例: `op read ... | pnpm secrets set KEY`）
    return new Promise((resolve, reject) => {
      let buf = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (c) => (buf += c));
      stdin.on("end", () => resolve(buf.replace(/\r?\n$/, "")));
      stdin.on("error", reject);
    });
  }
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    // エスケープシーケンス（貼り付け時の ESC[200~ … ESC[201~ や矢印キーなど）は値に含めない
    let esc: "none" | "start" | "csi" = "none";
    const done = (err?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      stdout.write("\n");
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (esc === "start") {
          esc = ch === "[" || ch === "O" ? "csi" : "none";
          continue;
        }
        if (esc === "csi") {
          if (ch >= "@" && ch <= "~") esc = "none"; // CSI の終端文字
          continue;
        }
        if (ch === "\u001b") {
          esc = "start";
          continue;
        }
        if (ch === "\r" || ch === "\n") return done();
        if (ch === "\u0003") return done(new Error("cancelled"));
        if (ch === "\u0008" || ch === "\u007f") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const profile = flag(rest, "--profile") ?? "local";

  switch (command) {
    case "set": {
      const key = requireKey(rest[0]);
      const value = (await readHidden(`${key} (${profile}): `)).trim();
      if (!value) throw new Error("空の値は登録できません");
      const problem = validateSecret(key, value);
      if (problem) throw new Error(`保存しませんでした: ${problem}`);
      (await keychain()).setSecret(profile, key, value);
      console.log(`saved ${key} → OS keychain (torise:${profile})`);
      break;
    }
    case "list": {
      const { values, missing, unavailable } = (await keychain()).readSecrets(profile, SECRET_KEYS);
      console.log(`profile: ${profile}`);
      for (const key of SECRET_KEYS) {
        const state = values[key] ? `set (${values[key].length} chars)` : unavailable.includes(key) ? "keychain unavailable" : "—";
        console.log(`  ${key.padEnd(Math.max(...SECRET_KEYS.map((k) => k.length)) + 2)} ${state}`);
      }
      if (missing.length) console.log(`\n未登録のキーは \`pnpm secrets set <KEY>\` で登録します`);
      break;
    }
    case "delete": {
      const key = requireKey(rest[0]);
      console.log((await keychain()).deleteSecret(profile, key) ? `deleted ${key} (torise:${profile})` : `${key} は登録されていません`);
      break;
    }
    case "check": {
      const findings = findPlaintextSecrets();
      if (findings.length === 0) {
        console.log("ok: 平文のシークレットと宣言漏れは見つかりませんでした");
        break;
      }
      for (const f of findings) console.error(`✗ ${f.file}: ${f.message}`);
      process.exit(1);
    }
    case "cf-put": {
      const key = requireKey(rest[0]);
      const env = flag(rest, "--env");
      if (!env || !(CF_ENVS as readonly string[]).includes(env)) {
        throw new Error(`--env は ${CF_ENVS.join(" | ")} のどちらかを必ず指定してください`);
      }
      // 値はこのスクリプトでは扱わず、wrangler の対話入力に任せる（ガイド 4.1）
      const r = spawnSync("wrangler", ["secret", "put", key, "--env", env], {
        stdio: "inherit",
        shell: process.platform === "win32",
      });
      process.exit(r.status ?? 1);
    }
    default:
      console.log("usage: pnpm secrets <set|list|delete|check|cf-put> ...  (詳細は scripts/secrets.ts の先頭コメント)");
      process.exit(command ? 1 : 0);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
