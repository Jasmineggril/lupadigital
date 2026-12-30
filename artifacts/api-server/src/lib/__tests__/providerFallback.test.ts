import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  getOpenAIModel,
  getFallbackProviders,
  isRetryableProviderError,
  geminiCreate,
} from "@workspace/integrations-openai-ai-server";

describe("getOpenAIModel", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("returns groq model when GROQ_API_KEY is set", () => {
    process.env.GROQ_API_KEY = "test";
    process.env.AI_INTEGRATIONS_GEMINI_BASE_URL = "";
    process.env.AI_INTEGRATIONS_GEMINI_API_KEY = "";
    process.env.GEMINI_API_KEY = "";

    expect(getOpenAIModel()).toBe("openai/gpt-oss-120b");
  });

  it("returns gemini model when GEMINI_API_KEY is set", () => {
    delete process.env.GROQ_API_KEY;
    delete process.env.AI_INTEGRATIONS_GEMINI_BASE_URL;
    process.env.GEMINI_API_KEY = "test";

    expect(getOpenAIModel()).toBe("gemini-2.5-flash");
  });

  it("returns openai model as fallback", () => {
    delete process.env.GROQ_API_KEY;
    delete process.env.AI_INTEGRATIONS_GEMINI_BASE_URL;
    delete process.env.AI_INTEGRATIONS_GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    process.env.OPENAI_API_KEY = "test";

    expect(getOpenAIModel()).toBe("gpt-5.4-mini");
  });
});

describe("isRetryableProviderError & getFallbackProviders", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("classifies 429, 413 TPM, 503 and timeout as retryable; rejects 400 validation errors", () => {
    expect(isRetryableProviderError("429 Too Many Requests: Rate limit reached (tokens per minute)")).toBe(true);
    expect(isRetryableProviderError("413 Request too large for TPM limit")).toBe(true);
    expect(isRetryableProviderError("503 Service Unavailable")).toBe(true);
    expect(isRetryableProviderError("Request timeout")).toBe(true);
    expect(isRetryableProviderError("400 Invalid JSON schema")).toBe(false);
  });

  it("builds an ordered multi-hop fallback chain (Groq → Gemini → OpenAI)", () => {
    process.env.GROQ_API_KEY = "gsk_test_123456";
    process.env.GEMINI_API_KEY = "AIzaTest123456";
    process.env.OPENAI_API_KEY = "sk-test-123456";
    delete process.env.AI_SKIP_GEMINI_FALLBACK;
    delete process.env.AI_SKIP_OPENAI_FALLBACK;

    const fallbacks = getFallbackProviders();
    expect(fallbacks.map((f) => [f.name, f.model])).toEqual([
      ["gemini", "gemini-2.5-flash"],
      ["openai", "gpt-5.4-mini"],
    ]);
  });

  it("geminiCreate filters out Gemini 2.5 thinking parts and forwards temperature", async () => {
    process.env.GEMINI_API_KEY = "AIzaTest123456";
    delete process.env.AI_INTEGRATIONS_GEMINI_BASE_URL;

    let capturedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  { text: "pensamento interno...", thought: true },
                  { text: '{"ok":true}' },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = (await geminiCreate({
      temperature: 0.2,
      max_tokens: 1024,
      messages: [{ role: "user", content: "teste" }],
    })) as { choices: Array<{ message: { content: string } }> };

    expect(res.choices[0].message.content).toBe('{"ok":true}');
    expect((capturedBody as any)?.generationConfig?.temperature).toBe(0.2);
  });
});
