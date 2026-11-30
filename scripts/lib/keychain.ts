/**
 * OS 標準のキーチェーンを読み書きする（開発ツール専用。アプリ本体からは import しないこと）。
 *   - Windows: 資格情報マネージャー（DPAPI で暗号化され、ユーザーアカウントに紐づく）
 *   - macOS  : Keychain
 *   - Linux  : Secret Service (libsecret / GNOME Keyring)
 * @napi-rs/keyring（Rust の keyring crate）経由で操作するので、OS ごとの CLI 差分を気にしなくてよい。
 *
 * 保管名: service = "torise:<profile>", account = キー名（例: torise:local / GOOGLE_GENERATIVE_AI_API_KEY）
 * profile を分けることで「ローカル・ステージング・本番で同じ鍵を使い回さない」運用を保つ。
 */
import { Entry } from "@napi-rs/keyring";

export const KEYCHAIN_APP = "torise";
export const DEFAULT_PROFILE = "local";

const PROFILE_RE = /^[a-z][a-z0-9-]{0,31}$/;

function entry(profile: string, key: string): Entry {
  if (!PROFILE_RE.test(profile)) throw new Error(`invalid profile: ${profile}`);
  return new Entry(`${KEYCHAIN_APP}:${profile}`, key);
}

export function getSecret(profile: string, key: string): string | null {
  return entry(profile, key).getPassword();
}

export function setSecret(profile: string, key: string, value: string): void {
  entry(profile, key).setPassword(value);
}

export function deleteSecret(profile: string, key: string): boolean {
  return entry(profile, key).deletePassword();
}

/**
 * 指定したキーをまとめて読み出す。キーチェーンが使えない環境（CI の Linux など）でも落ちないよう、
 * 読み出しに失敗したキーは unavailable として返す。
 */
export function readSecrets(
  profile: string,
  keys: readonly string[],
): { values: Record<string, string>; missing: string[]; unavailable: string[] } {
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const unavailable: string[] = [];
  for (const key of keys) {
    try {
      const v = getSecret(profile, key);
      if (v) values[key] = v;
      else missing.push(key);
    } catch {
      unavailable.push(key);
    }
  }
  return { values, missing, unavailable };
}
