/**
 * 平文で書かれたシークレットを検出する（docs/secrets.md のチェックリスト「設定と機密の分離」）。
 *   - .env / .env.* / .dev.vars / .dev.vars.*（*.example を除く）に、SECRET_KEYS のキーが値付きで書かれていないか
 *   - wrangler.jsonc の vars（すべての env を含む）に SECRET_KEYS のキーが入っていないか
 *   - wrangler.jsonc の secrets.required に REQUIRED_SECRET_KEYS がすべて宣言されているか（ローカルでの注入とデプロイ時の存在確認のため）
 *     （OPTIONAL_SECRET_KEYS は無くても動くので、宣言しなくてよい）
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { REQUIRED_SECRET_KEYS, SECRET_KEYS } from "../../src/env";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ENV_FILE_RE = /^\.(env|dev\.vars)(\..+)?$/;

export type Finding = { file: string; message: string };

export function stripJsonComments(src: string): string {
  // 文字列リテラルは残し、// と /* */ のコメントだけ除去する
  return src.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, str: string | undefined) => str ?? "");
}

function scanEnvFiles(): Finding[] {
  const findings: Finding[] = [];
  for (const name of readdirSync(ROOT)) {
    if (!ENV_FILE_RE.test(name) || name.endsWith(".example")) continue;
    const lines = readFileSync(path.join(ROOT, name), "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!m) return;
      const [, key, raw = ""] = m;
      const value = raw.replace(/\s+#.*$/, "").trim().replace(/^["']|["']$/g, "");
      if ((SECRET_KEYS as readonly string[]).includes(key!) && value !== "") {
        findings.push({ file: `${name}:${i + 1}`, message: `${key} が平文で書かれています` });
      }
    });
  }
  return findings;
}

type WranglerEnvBlock = { vars?: Record<string, unknown>; secrets?: { required?: string[] } } & Record<string, unknown>;
type WranglerConfig = WranglerEnvBlock & { env?: Record<string, WranglerEnvBlock> };

/**
 * env に引き継がれないバインディング設定。トップレベルにあって env に無いと、その env の Worker では黙って使えなくなる
 * （実際に durable_objects の書き漏れで、本番だけ厳密な回数制限が効いていなかった）。
 */
const NON_INHERITED_BINDINGS = ["durable_objects", "ratelimits"] as const;

function bindingNames(value: unknown): string[] {
  const list = Array.isArray(value) ? value : ((value as { bindings?: unknown[] } | undefined)?.bindings ?? []);
  return list.map((b) => (b as { name?: string; binding?: string }).name ?? (b as { binding?: string }).binding ?? "?");
}

function scanWrangler(): Finding[] {
  const file = path.join(ROOT, "wrangler.jsonc");
  if (!existsSync(file)) return [];
  const config = JSON.parse(stripJsonComments(readFileSync(file, "utf8"))) as WranglerConfig;
  const blocks: Array<[string, WranglerEnvBlock]> = [["(top-level)", config], ...Object.entries(config.env ?? {})];
  const findings: Finding[] = [];
  for (const [name, block] of blocks) {
    for (const key of Object.keys(block.vars ?? {})) {
      if ((SECRET_KEYS as readonly string[]).includes(key)) {
        findings.push({ file: `wrangler.jsonc [${name}].vars`, message: `${key} は vars ではなく Secret で管理してください` });
      }
    }
    // secrets.required は env 間で継承されないので、env ごとに宣言されているか確認する
    const declared = new Set(block.secrets?.required ?? []);
    const undeclared = REQUIRED_SECRET_KEYS.filter((k) => !declared.has(k));
    if (undeclared.length) {
      findings.push({
        file: `wrangler.jsonc [${name}].secrets.required`,
        message: `宣言されていません: ${undeclared.join(", ")}`,
      });
    }
  }
  // 引き継がれないバインディングが、トップレベルと同じ名前で各 env にもあるか
  for (const [name, block] of Object.entries(config.env ?? {})) {
    for (const key of NON_INHERITED_BINDINGS) {
      const expected = bindingNames(config[key]);
      const actual = new Set(bindingNames(block[key]));
      const missing = expected.filter((n) => !actual.has(n));
      if (missing.length) {
        findings.push({
          file: `wrangler.jsonc [${name}].${key}`,
          message: `env に引き継がれない設定です。この env にも書いてください: ${missing.join(", ")}`,
        });
      }
    }
  }
  return findings;
}

export function findPlaintextSecrets(): Finding[] {
  return [...scanEnvFiles(), ...scanWrangler()];
}

export function assertNoPlaintextSecrets(): void {
  const findings = findPlaintextSecrets();
  if (findings.length === 0) return;
  const detail = findings.map((f) => `  - ${f.file}: ${f.message}`).join("\n");
  throw new Error(
    `平文のシークレット、または宣言漏れを検出しました:\n${detail}\n` +
      "値は `pnpm secrets set <KEY>` で OS キーチェーンへ移し、ファイルからは削除してください。",
  );
}
