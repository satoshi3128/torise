/**
 * OS キーチェーンからシークレットを読み出し、子プロセスの「環境変数」として渡して指定コマンドを起動するラッパー。
 *
 *   tsx scripts/with-secrets.ts [--profile <name>] [--require KEY,...] -- <command> [args...]
 *
 * docs/secrets.md にあるとおり、ディスクに平文を書かず、コマンドライン引数にも載せない
 * （引数はプロセス一覧から見えてしまうため、ガイドの方式 A の --var より露出が少ない）。
 * 値は起動時にメモリ上で受け渡すだけ。
 *
 * - すでに process.env にあるキーはそちらを優先する（CI が Secret を注入する場合など）
 * - 登録されていないキーは警告のみ。--require で指定したキーが無ければ起動しない
 */
import { spawn } from "node:child_process";
import { OPTIONAL_SECRET_KEYS, SECRET_KEYS } from "../src/env";
import { DEFAULT_PROFILE, readSecrets } from "./lib/keychain";
import { assertNoPlaintextSecrets } from "./lib/plaintext-guard";

function parseArgs(argv: string[]) {
  const sep = argv.indexOf("--");
  const own = sep === -1 ? [] : argv.slice(0, sep);
  const command = sep === -1 ? argv : argv.slice(sep + 1);
  let profile = process.env.SECRETS_PROFILE ?? DEFAULT_PROFILE;
  let required: string[] = [];
  for (let i = 0; i < own.length; i++) {
    const a = own[i];
    if (a === "--profile") profile = own[++i] ?? profile;
    else if (a === "--require") required = (own[++i] ?? "").split(",").filter(Boolean);
    else throw new Error(`unknown option: ${a}`);
  }
  if (command.length === 0) throw new Error("usage: with-secrets [--profile p] [--require K1,K2] -- <command> [args...]");
  return { profile, required, command };
}

function main() {
  const { profile, required, command } = parseArgs(process.argv.slice(2));

  // 平文ファイルへ戻ってしまうのを防ぐ（.env* にシークレットの値が書かれていたら起動しない）
  assertNoPlaintextSecrets();

  const pending = SECRET_KEYS.filter((k) => !process.env[k]);
  const { values, missing, unavailable } = readSecrets(profile, pending);

  const loaded = Object.keys(values);
  const tag = `[with-secrets:${profile}]`;
  if (loaded.length) console.error(`${tag} keychain → env: ${loaded.join(", ")}`);
  // 無くても動くキー（OPTIONAL_SECRET_KEYS）は、未登録でも知らせない
  const missingRequired = missing.filter((k) => !(OPTIONAL_SECRET_KEYS as readonly string[]).includes(k));
  if (missingRequired.length) console.error(`${tag} not set: ${missingRequired.join(", ")}  (pnpm secrets set <KEY>)`);
  if (unavailable.length) console.error(`${tag} keychain unavailable for: ${unavailable.join(", ")}`);

  const absent = required.filter((k) => !process.env[k] && !values[k]);
  if (absent.length) {
    console.error(`${tag} required secrets missing: ${absent.join(", ")}`);
    process.exit(1);
  }

  const [cmd, ...args] = command as [string, ...string[]];
  const child = spawn(cmd, args, {
    stdio: "inherit",
    env: { ...process.env, ...values },
    // Windows では .cmd シム（next, drizzle-kit 等）の解決にシェルが必要。シークレットは env で渡すので引数には現れない
    shell: process.platform === "win32",
  });

  const forward = (sig: NodeJS.Signals) => () => child.kill(sig);
  process.on("SIGINT", forward("SIGINT"));
  process.on("SIGTERM", forward("SIGTERM"));
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  child.on("error", (err) => {
    console.error(`${tag} failed to start: ${err.message}`);
    process.exit(1);
  });
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
