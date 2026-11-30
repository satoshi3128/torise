// CLI スクリプト用: Next.js と同じく .env.local を読み込む（他の import より先に import すること）
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
