/**
 * @file niasci.ts
 * @description Rotas da API para os módulos NIASci do LUPA Digital.
 *
 * Cada módulo possui uma rota POST que:
 * 1. Valida o corpo da requisição com Zod
 * 2. Delega o processamento ao AIService (nunca chama OpenAI diretamente)
 * 3. Retorna o resultado estruturado como JSON
 * 4. Registra erros com mensagens amigáveis
 *
 * Todas as rotas ficam antes do resourcesRouter no index.ts para evitar
 * conflito com o middleware requireAuth() global do resourcesRouter.
 *
 * Módulos:
 *   POST /niasci/elattes/analyze    — Análise de currículo Lattes
 *   POST /niasci/artigos/analyze    — Análise de artigo científico
 *   POST /niasci/projetos/analyze   — Geração de plano de projeto
 *   POST /niasci/planetario/generate — Conteúdo educativo científico
 *   POST /niasci/chat               — Chat com Assistente IA
 */

import { Router, type IRouter } from "express";
import { getStore } from "../lib/lupa/store";
import { participationAssistantContext, projectContext, projectContextPrompt } from "../lib/lupa/participations";
import { z } from "zod";
import {
  analyzeLattes,
  analyzeArtigo,
  analyzeProject,
  generatePlanetario,
  chatNiasci,
} from "../lib/aiService";
import { getReqUserId, requireAuth } from "../lib/supabase";
import { classifyAiError } from "../lib/processingErrors";
import { httpSelectTwoFilters } from "../lib/db-http";

const router: IRouter = Router();

// ── e-Lattes ─────────────────────────────────────────────────────────────────

/**
 * Schema de validação para a rota de análise do Lattes.
 * O texto deve ter pelo menos 100 caracteres para garantir conteúdo suficiente.
 */
const LatteAnalyzeSchema = z.object({
  text: z.string().min(100, "Texto do currículo muito curto para análise.").max(20000),
});

/**
 * POST /niasci/elattes/analyze
 * Analisa um currículo Lattes e retorna dados estruturados.
 *
 * Corpo: { text: string } — texto extraído do PDF ou colado pelo usuário
 * Resposta: objeto com resumo, timeline, competências, publicações, áreas, sugestões
 */
router.post("/niasci/elattes/analyze", requireAuth(), async (req, res): Promise<void> => {
  const parsed = LatteAnalyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Texto inválido." });
    return;
  }

  try {
    const result = await analyzeLattes(parsed.data.text, { userId: getReqUserId(req) });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const classification = classifyAiError(message);
    req.log?.error({ error: message, reason: classification.reason }, classification.logMessage ?? "e-Lattes analysis failed");
    res.status(classification.status).json({ error: classification.userMessage });
  }
});

// ── Artigos Científicos ───────────────────────────────────────────────────────

/**
 * Schema de validação para a rota de análise de artigos.
 */
const ArtigoAnalyzeSchema = z.object({
  text: z.string().min(50, "Texto do artigo muito curto.").max(20000),
});

/**
 * POST /niasci/artigos/analyze
 * Analisa um artigo científico e extrai sua estrutura acadêmica completa.
 *
 * Corpo: { text: string } — texto completo do artigo
 * Resposta: objeto com título, tipo, resumo, objetivo, metodologia, resultados, etc.
 */
router.post("/niasci/artigos/analyze", requireAuth(), async (req, res): Promise<void> => {
  const parsed = ArtigoAnalyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Texto inválido." });
    return;
  }

  try {
    const result = await analyzeArtigo(parsed.data.text, { userId: getReqUserId(req) });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const classification = classifyAiError(message);
    req.log?.error({ error: message, reason: classification.reason }, classification.logMessage ?? "Artigo analysis failed");
    res.status(classification.status).json({ error: classification.userMessage });
  }
});

// ── Projetos ──────────────────────────────────────────────────────────────────

/**
 * Schema de validação para a geração de plano de projeto.
 */
const ProjetoAnalyzeSchema = z.object({
  description: z.string().min(30, "Descreva o projeto com pelo menos 30 caracteres.").max(8000),
  /** Participação de origem: o servidor busca edital, exigências e perfil (com dono verificado). */
  participation_id: z.string().uuid().optional(),
});

/**
 * POST /niasci/projetos/analyze
 * Gera um plano de projeto científico completo a partir de uma descrição.
 *
 * Corpo: { description: string } — descrição livre do projeto
 * Resposta: plano completo com objetivos, equipe, cronograma, riscos, etc.
 */
router.post("/niasci/projetos/analyze", requireAuth(), async (req, res): Promise<void> => {
  const parsed = ProjetoAnalyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Descrição inválida." });
    return;
  }

  const userId = getReqUserId(req);
  let context: string | undefined;
  if (parsed.data.participation_id) {
    if (!userId) {
      res.status(401).json({ error: "Entre na sua conta para usar o contexto da participação." });
      return;
    }
    try {
      const store = getStore();
      const p = await store.getParticipation(String(userId), parsed.data.participation_id);
      if (!p) {
        res.status(404).json({ error: "Participação não encontrada." });
        return;
      }
      const o = p.opportunity_id ? await store.getOpportunity(p.opportunity_id) : null;
      context = projectContextPrompt(projectContext(p, o, await store.getProfile(String(userId))));
    } catch (err) {
      req.log?.error({ error: err instanceof Error ? err.message : String(err) }, "projeto:context failed");
      res.status(503).json({ error: "Não foi possível carregar o contexto da participação agora. Tente novamente." });
      return;
    }
  }

  try {
    const result = await analyzeProject(parsed.data.description, { userId, context });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const classification = classifyAiError(message);
    req.log?.error({ error: message, reason: classification.reason }, classification.logMessage ?? "Projeto analysis failed");
    res.status(classification.status).json({ error: classification.userMessage });
  }
});

// ── Planetário ────────────────────────────────────────────────────────────────

/**
 * Schema de validação para a geração de conteúdo educativo.
 */
const PlanetarioGenerateSchema = z.object({
  topic: z.string().min(3, "Informe um tema com pelo menos 3 caracteres.").max(300),
  audience: z.enum(["criancas", "jovens", "adultos", "geral"]).default("geral"),
});

/**
 * POST /niasci/planetario/generate
 * Gera conteúdo científico educativo adaptado ao público-alvo.
 *
 * Corpo: { topic: string, audience: "criancas"|"jovens"|"adultos"|"geral" }
 * Resposta: roteiro, curiosidades, quiz, slides, glossário e fontes
 */
router.post("/niasci/planetario/generate", requireAuth(), async (req, res): Promise<void> => {
  const parsed = PlanetarioGenerateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Dados inválidos." });
    return;
  }

  try {
    const result = await generatePlanetario(
      parsed.data.topic,
      parsed.data.audience,
      { userId: getReqUserId(req) },
    );
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const classification = classifyAiError(message);
    req.log?.error({ error: message, reason: classification.reason }, classification.logMessage ?? "Planetario generation failed");
    res.status(classification.status).json({ error: classification.userMessage });
  }
});

// ── Assistente IA ─────────────────────────────────────────────────────────────

/**
 * Schema de validação para o chat do Assistente IA.
 * Aceita um histórico de mensagens, contexto opcional e historyId opcional.
 * Quando historyId é fornecido (e o usuário autenticado é o dono), o backend
 * busca o result_json salvo no Supabase e constrói um contexto controlado
 * a partir dos fatos consolidados.
 */
const ChatSchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(["user", "assistant"]),
      content: z.string().min(1).max(4000),
    }),
  ).min(1).max(30),
  context: z.string().max(8000).optional(),
  historyId: z.coerce.number().int().positive().optional(),
  /** Participação ou projeto escolhidos pela pessoa como contexto (o servidor confere o dono) */
  participationId: z.string().uuid().optional(),
  projectId: z.string().min(1).max(80).optional(),
});

/**
 * Constrói contexto estruturado a partir do result_json salvo.
 * Extrai apenas fatos consolidados: cronograma, elegibilidade, checklist,
 * documentos exigidos, interpretação, premiação e tema.
 */
export function buildStructuredContext(resultJson: Record<string, unknown>): string {
  const sections: string[] = [];

  // Fatos conferidos no texto do edital vêm primeiro e prevalecem sobre a interpretação da IA
  const fatos = resultJson.fatos as
    | { prazo_inscricao?: { texto?: string; evidencia?: string } | null; conflitos?: Array<{ mensagem?: string }>; exigencias?: Array<{ texto?: string; origem?: string; evidencia?: string | null; nao_confirmado?: string[] }>; campos?: Array<{ rotulo?: string; estado?: string }> }
    | undefined;
  if (fatos && typeof fatos === "object") {
    const lines: string[] = [];
    if (fatos.prazo_inscricao?.texto) lines.push(`Prazo de inscrição (do documento): ${fatos.prazo_inscricao.texto} — trecho: "${fatos.prazo_inscricao.evidencia ?? ""}"`);
    else lines.push("Prazo de inscrição: não localizado no texto do documento.");
    for (const c of fatos.conflitos ?? []) if (c.mensagem) lines.push(`Divergência: ${c.mensagem}`);
    for (const e of fatos.exigencias ?? []) {
      if (e.origem === "edital") lines.push(`Exigência do edital: ${e.texto} — trecho: "${e.evidencia}"${e.nao_confirmado?.length ? ` (NÃO confirmado no edital: ${e.nao_confirmado.join(", ")})` : ""}`);
      else lines.push(`Sem trecho no edital (não afirmar como exigência): ${e.texto}`);
    }
    const missing = (fatos.campos ?? []).filter((c) => c.estado === "nao_localizado").map((c) => c.rotulo);
    if (missing.length) lines.push(`Não localizado automaticamente no texto: ${missing.join(", ")}`);
    sections.push(`## FATOS CONFERIDOS NO DOCUMENTO (prevalecem)\n${lines.join("\n")}`);
  }

  const interp = resultJson.interpretation as Record<string, unknown> | undefined;
  if (interp) {
    const parts: string[] = [];
    if (interp.summary) parts.push(`Resumo: ${interp.summary}`);
    if (interp.objective) parts.push(`Objetivo: ${interp.objective}`);
    if (interp.targetAudience) parts.push(`Público-alvo: ${interp.targetAudience}`);
    if (interp.deadlines) parts.push(`Prazos: ${interp.deadlines}`);
    if (parts.length) sections.push(`## INTERPRETAÇÃO\n${parts.join("\n")}`);
  }

  const cronograma = resultJson.cronograma as Record<string, unknown> | undefined;
  if (cronograma && Array.isArray(cronograma.items)) {
    const items = cronograma.items as Array<Record<string, unknown>>;
    const lines = items.map((item) => {
      const parts = [
        `- ${item.fase}: ${item.periodo}`,
        item.descricao ? `  ${item.descricao}` : "",
        item.vigente === false ? "  [ALTERADO]" : "",
        item.vigente === true ? "  [VIGENTE]" : "",
      ].filter(Boolean);
      return parts.join("\n");
    });
    sections.push(`## CRONOGRAMA\n${lines.join("\n")}`);

    const retificacoes = cronograma.retificacoes as Array<Record<string, unknown>> | undefined;
    if (retificacoes?.length) {
      const retLines = retificacoes.map((r) => `- ${r.campo}: "${r.valorOriginal}" → "${r.valorVigente}"`);
      sections.push(`## RETIFICAÇÕES\n${retLines.join("\n")}`);
    }
  }

  const elegibilidade = resultJson.elegibilidade as Record<string, unknown> | undefined;
  if (elegibilidade && Array.isArray(elegibilidade.criteria)) {
    const criteria = elegibilidade.criteria as Array<Record<string, unknown>>;
    const lines = criteria.map((c) => {
      const atendeVal = c.atende === true ? "atende" : c.atende === false ? "não atende" : `parcialmente: ${c.atende}`;
      return `- ${c.criterio}: ${atendeVal}${c.observacao ? ` (${c.observacao})` : ""}`;
    });
    sections.push(`## ELEGIBILIDADE\n${lines.join("\n")}`);
  }

  const checklist = resultJson.checklist as Record<string, unknown> | undefined;
  if (checklist && Array.isArray(checklist.items)) {
    const items = checklist.items as Array<Record<string, unknown>>;
    const lines = items.map((i) => `- ${i.doc}${i.obrigatorio ? " (obrigatório)" : ""}: ${i.checked ? "✓" : "✗"}${i.observacao ? ` — ${i.observacao}` : ""}`);
    sections.push(`## CHECKLIST DE DOCUMENTOS\n${lines.join("\n")}`);
  }

  const docsExigidos = resultJson.documentosExigidos as Record<string, unknown> | undefined;
  if (docsExigidos && Array.isArray(docsExigidos.items)) {
    const items = docsExigidos.items as Array<Record<string, unknown>>;
    const lines = items.map((i) => `- ${i.nome}${i.obrigatorio ? " (obrigatório)" : ""}`);
    sections.push(`## DOCUMENTOS EXIGIDOS\n${lines.join("\n")}`);
  }

  const premiacao = resultJson.premiacao as Record<string, unknown> | undefined;
  if (premiacao) {
    const parts: string[] = [];
    if (Array.isArray(premiacao.items)) {
      for (const item of premiacao.items as Array<Record<string, unknown>>) {
        parts.push(`- ${item.categoria}: ${item.valor}`);
      }
    }
    if (parts.length) sections.push(`## PREMIAÇÃO\n${parts.join("\n")}`);
  }

  const tema = resultJson.tema as Record<string, unknown> | undefined;
  if (tema?.titulo) sections.push(`## TEMA\n${tema.titulo}`);

  const documento = resultJson.documento as Record<string, unknown> | undefined;
  if (documento) {
    const parts: string[] = [];
    if (documento.titulo) parts.push(`Título: ${documento.titulo}`);
    if (documento.orgao) parts.push(`Órgão: ${documento.orgao}`);
    if (parts.length) sections.push(`## IDENTIFICAÇÃO DO DOCUMENTO\n${parts.join("\n")}`);
  }

  return sections.join("\n\n");
}

/**
 * POST /niasci/chat
 * Processa uma mensagem do chat científico do Assistente IA.
 * Requer autenticação (requireAuth).
 *
 * Quando historyId é fornecido, busca o result_json salvo no Supabase
 * filtrando por id + user_id (owner check). Se o registro não pertencer
 * ao usuário, retorna 404 sem revelar existência.
 *
 * Corpo: { messages: {role, content}[], context?: string, historyId?: number }
 * Resposta: { reply: string } — resposta do assistente
 */
router.post("/niasci/chat", requireAuth(), async (req, res): Promise<void> => {
  const parsed = ChatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Dados da mensagem inválidos." });
    return;
  }

  const userId = getReqUserId(req);
  const serverSections: string[] = [];
  let structuredContext = false;

  if (parsed.data.historyId && userId) {
    try {
      const rows = await httpSelectTwoFilters(
        "agent_results",
        "id", parsed.data.historyId,
        "user_id", userId,
        { limit: 1 },
      );
      const row = rows[0] as any;

      if (!row) {
        // 404 genérico — não revela se o registro existe
        res.status(404).json({ error: "Análise não encontrada." });
        return;
      }

      if (typeof row.resultJson === "object" && row.resultJson !== null) {
        const structuredCtx = buildStructuredContext(row.resultJson as Record<string, unknown>);
        if (structuredCtx) {
          serverSections.push(`ANÁLISE SALVA DO EDITAL (fonte única de verdade — use APENAS estes fatos):\n\n${structuredCtx}`);
          structuredContext = true;
        }
      }
    } catch (err) {
      // Sanitizado: registra apenas requestId e erro genérico
      req.log?.warn({ requestId: (req as any).requestId, historyId: parsed.data.historyId }, "Falha ao carregar contexto do histórico");
    }
  }

  // Participação/projeto escolhidos: só os da própria conta (404 genérico, sem revelar se existe)
  if (userId && parsed.data.participationId) {
    const part = await getStore().getParticipation(userId, parsed.data.participationId).catch(() => null);
    if (!part) {
      res.status(404).json({ error: "Participação não encontrada." });
      return;
    }
    serverSections.push(participationAssistantContext(part));
  }
  if (userId && parsed.data.projectId) {
    const rows = await httpSelectTwoFilters("research_projects", "id", parsed.data.projectId, "user_id", userId, { limit: 1 }).catch(() => []);
    const prj = rows[0] as Record<string, unknown> | undefined;
    if (!prj) {
      res.status(404).json({ error: "Projeto não encontrado." });
      return;
    }
    const manual = prj.manual as { objective?: string; stages?: Array<{ name: string; status: string }> } | null;
    const plan = prj.plan as Record<string, unknown> | null;
    const lines = [`PROJETO SELECIONADO PELA PESSOA: "${String(prj.title ?? "Sem título")}"`];
    if (prj.description) lines.push(`DESCRIÇÃO: ${String(prj.description).slice(0, 1500)}`);
    if (manual?.objective) lines.push(`OBJETIVO: ${manual.objective.slice(0, 800)}`);
    if (manual?.stages?.length) lines.push(`ETAPAS: ${manual.stages.slice(0, 20).map((s) => `${s.name} (${s.status})`).join("; ")}`);
    if (plan) lines.push(`PLANO (resumo): ${JSON.stringify(plan).slice(0, 2500)}`);
    lines.push(`ONDE CONTINUAR: /niasci/projetos?projeto=${String(prj.id)}`);
    serverSections.push(lines.join("\n"));
  }

  const serverContext = serverSections.join("\n\n") || undefined;

  try {
    const reply = await chatNiasci(
      parsed.data.messages,
      serverContext ?? parsed.data.context,
      {
        userId,
        structuredContext,
        userContext: serverContext ? parsed.data.context : undefined,
        contextFromServer: Boolean(serverContext),
      },
    );
    res.json({ reply });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const classification = classifyAiError(message);
    req.log?.error({ error: classification.reason, requestId: (req as any).requestId }, classification.logMessage ?? "NIASci chat failed");
    if (classification.status === 429) {
      res.status(429).json({ error: classification.userMessage });
      return;
    }
    res.status(classification.status).json({ error: classification.userMessage });
  }
});

export default router;
