import { describe, expect, it, vi } from "vitest";

import { sendTelegram } from "../src/notify";
import type { Env } from "../src/types";

const env = {
  TELEGRAM_API_URL: "https://api.telegram.org",
  TELEGRAM_BOT_TOKEN: "123456:test-token",
  TELEGRAM_CHAT_ID: "123456789",
  NOTIFY_MAX_ATTEMPTS: "3",
  NOTIFY_RETRY_BACKOFF_MS: "0",
} as Env;

describe("Telegram delivery timeout", () => {
  it("attaches a bounded abort signal to every request", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.signal?.aborted).toBe(false);
      return Response.json({ ok: true });
    });

    const result = await sendTelegram("test", env, fetcher, vi.fn(async () => undefined));

    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(1);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
