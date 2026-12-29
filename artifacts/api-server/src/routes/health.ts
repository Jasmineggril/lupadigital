import { checkAiKey } from "../lib/aiKeyCheck";
import { Router, type IRouter, type Request, type Response } from "express";
import getSupabaseAdmin from "../lib/supabase";
import { cacheStats } from "../lib/aiCache";

const HEALTHZ_TIMEOUT_MS = 5_000;

const router: IRouter = Router();

function getRequestId(req: Request): string {
  return (req as any).id ?? "unknown";
}

/**
 * GET /healthz — Liveness probe (always 200 if server is running).
 */
router.get("/healthz", (_req: Request, res: Response) => {
  // Versão publicada pelo deploy da VPS (scripts/ops/deploy-vps.sh). Ausente em
  // outros ambientes (Vercel, testes) — o GitHub Actions usa este campo para
  // confirmar que o código novo é que está no ar.
  const version = process.env.LUPA_GIT_SHA?.trim();

  res.json({
    status: "ok",
    ...(version ? { version } : {}),
    timestamp: new Date().toISOString(),
    uptime: Math.round(process.uptime()),
    memory: {
      rss: Math.round(process.memoryUsage().rss / 1024 / 1024),
      heap: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    },
    cache: cacheStats(),
  });
});

/**
 * GET /readyz — Readiness probe (checks DB connectivity).
 */
router.get("/readyz", async (req: Request, res: Response) => {
  const requestId = getRequestId(req);
  const start = performance.now();

  try {
    const supabase = getSupabaseAdmin();
    const result = await Promise.race([
      supabase
        .from("edital_analyses")
        .select("id", { head: true, count: "exact" })
        .limit(1),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), HEALTHZ_TIMEOUT_MS),
      ),
    ]);

    const ok = !result.error;
    const duration = Math.round(performance.now() - start);

    if (ok) {
      req.log?.info({ requestId, code: "DB_OK", duration, database: { ok } }, "Readiness check passed");
    } else {
      req.log?.warn({ requestId, code: "DB_ERROR", duration, database: { ok, error: result.error?.message } }, "Readiness check degraded");
    }

    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      database: { ok, detail: ok ? null : "Banco de dados indisponível" },
      requestId,
      duration,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isTimeout = message.includes("timeout");
    const code = isTimeout ? "ERR_DB_TIMEOUT" : "ERR_DB_AUTH";
    const detail = isTimeout
      ? "Tempo limite ou host inacessível"
      : "Credenciais inválidas";
    const duration = Math.round(performance.now() - start);

    req.log?.warn(
      { requestId, code, duration, database: { ok: false } },
      "Readiness check failed",
    );

    res.status(503).json({
      status: "error",
      database: { ok: false, detail },
      requestId,
      duration,
    });
  }
});

/**
 * GET /readyz/deep — Deep readiness (DB + AI provider check).
 */
router.get("/readyz/deep", async (req: Request, res: Response) => {
  const requestId = getRequestId(req);
  const checks: Record<
    string,
    { ok: boolean; detail?: string; durationMs: number }
  > = {};

  // DB check
  const dbStart = performance.now();
  try {
    const supabase = getSupabaseAdmin();
    const result = await Promise.race([
      supabase
        .from("edital_analyses")
        .select("id", { head: true, count: "exact" })
        .limit(1),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), HEALTHZ_TIMEOUT_MS),
      ),
    ]);
    if (result.error) {
      // Detalhe completo só no log; a resposta pública não expõe mensagens do banco
      req.log?.warn(
        { requestId, error: result.error.message },
        "Deep readiness: database check failed",
      );
    }
    checks.database = {
      ok: !result.error,
      detail: result.error ? "Falha ao consultar o banco" : undefined,
      durationMs: Math.round(performance.now() - dbStart),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    req.log?.warn(
      { requestId, error: message },
      "Deep readiness: database check failed",
    );
    checks.database = {
      ok: false,
      detail:
        message === "timeout" ? "Tempo limite" : "Falha ao consultar o banco",
      durationMs: Math.round(performance.now() - dbStart),
    };
  }

  // AI provider check: valida a chave no provedor (GET /models, sem gastar tokens)
  const aiStart = performance.now();
  const ai = await checkAiKey();
  checks.ai = {
    ok: ai.ok,
    detail: ai.ok ? undefined : ai.detail,
    durationMs: Math.round(performance.now() - aiStart),
  };

  const allOk = Object.values(checks).every((c) => c.ok);

  res.status(allOk ? 200 : 503).json({
    status: allOk ? "ok" : "degraded",
    checks,
    requestId,
  });
});

export default router;
