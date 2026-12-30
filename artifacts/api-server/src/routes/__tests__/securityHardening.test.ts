/**
 * Testes HTTP reais para os endurecimentos de segurança e confiabilidade:
 *  - Rotas /api/niasci/* exigem autenticação (401 sem token);
 *  - GET /api/readyz retorna 503 sem vazar erro cru do banco quando degradado;
 *  - JSON malformado retorna 400 (e não 500);
 *  - chunkDocument não duplica o próprio overlap no chunk atual.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import app from "../../app";
import * as supabaseMod from "../../lib/supabase";
import { chunkDocument } from "../../lib/aiService";

describe("endurecimento de rotas HTTP", () => {
  let server: Server;
  let baseUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("todas as rotas /api/niasci/* recusam requisições sem autenticação com 401", async () => {
    const routes: Array<[string, Record<string, unknown>]> = [
      ["/api/niasci/elattes/analyze", { text: "x".repeat(120) }],
      ["/api/niasci/artigos/analyze", { text: "x".repeat(80) }],
      ["/api/niasci/projetos/analyze", { description: "Descrição de teste com mais de trinta caracteres." }],
      ["/api/niasci/planetario/generate", { topic: "Astronomia" }],
      ["/api/niasci/chat", { messages: [{ role: "user", content: "Olá" }] }],
    ];
    for (const [path, payload] of routes) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      expect(res.status, `Esperado 401 em ${path}`).toBe(401);
    }
  });

  it("JSON malformado devolve HTTP 400 (nunca 500)", async () => {
    const res = await fetch(`${baseUrl}/api/edital/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{json-invalido",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/JSON inválido/i);
  });

  it("GET /api/readyz devolve 503 sem expor detalhe interno quando o banco falha", async () => {
    vi.spyOn(supabaseMod, "default").mockReturnValue({
      from: () => ({
        select: () => ({
          limit: async () => ({ error: { message: "password authentication failed for user postgres" } }),
        }),
      }),
    } as any);

    const res = await fetch(`${baseUrl}/api/readyz`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { status?: string; database?: { ok?: boolean; detail?: string } };
    expect(body.status).toBe("degraded");
    expect(body.database?.ok).toBe(false);
    expect(body.database?.detail).not.toContain("password");
    expect(body.database?.detail).not.toContain("postgres");
  });

  it("chunkDocument não auto-duplica o texto dentro do mesmo chunk", () => {
    const unique = "MARCADOR-UNICO-DE-BLOCO-12345";
    const chunks = chunkDocument(`Texto curto inicial.\n\n${unique}`);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text.split(unique).length - 1).toBe(1);
  });
});
