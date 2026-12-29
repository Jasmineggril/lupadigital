-- ============================================================================
-- 20261203 — Hardening de RLS: bloqueio de escrita direta pelo cliente (PostgREST)
--            e isolamento de documentos/eventos de oportunidades rejeitadas.
--
-- Problema corrigido:
--   1. ai_usage_logs ainda mantinha a política ai_usage_logs_delete_own, permitindo
--      que um usuário autenticado apagasse a própria trilha de auditoria/custos de IA.
--   2. 13+ tabelas gerenciadas pela API Express ainda permitiam INSERT/UPDATE/DELETE
--      diretos por `authenticated`, possibilitando contornar validação Zod,
--      SERVER_CONTROLLED_FIELDS, versionamento otimista e limites de negócio.
--   3. opportunity_documents e opportunity_events usavam USING (true) no SELECT,
--      expondo documentos e texto extraído de oportunidades marcadas como 'rejeitado'.
--
-- O front-end não executa nenhuma escrita direta nessas tabelas via PostgREST —
-- todas as mutações passam pela API Express com service_role.
-- Idempotente: segura para execução repetida (CI aplica todas as migrações 2x).
-- ============================================================================

-- 1. ai_usage_logs: remove política de DELETE remanescente e revoga mutações
DROP POLICY IF EXISTS "ai_usage_logs_delete_own" ON public.ai_usage_logs;
REVOKE INSERT, UPDATE, DELETE ON public.ai_usage_logs FROM anon, authenticated;

-- 2. Tabelas legadas e de recursos: remove políticas de escrita direta pelo cliente
DROP POLICY IF EXISTS "edital_analyses_insert_own" ON public.edital_analyses;
DROP POLICY IF EXISTS "edital_analyses_update_own" ON public.edital_analyses;
DROP POLICY IF EXISTS "edital_analyses_delete_own" ON public.edital_analyses;
REVOKE INSERT, UPDATE, DELETE ON public.edital_analyses FROM anon, authenticated;

DROP POLICY IF EXISTS "lattes_profiles_insert_own" ON public.lattes_profiles;
DROP POLICY IF EXISTS "lattes_profiles_update_own" ON public.lattes_profiles;
DROP POLICY IF EXISTS "lattes_profiles_delete_own" ON public.lattes_profiles;
REVOKE INSERT, UPDATE, DELETE ON public.lattes_profiles FROM anon, authenticated;

DROP POLICY IF EXISTS "article_analyses_insert_own" ON public.article_analyses;
DROP POLICY IF EXISTS "article_analyses_update_own" ON public.article_analyses;
DROP POLICY IF EXISTS "article_analyses_delete_own" ON public.article_analyses;
REVOKE INSERT, UPDATE, DELETE ON public.article_analyses FROM anon, authenticated;

DROP POLICY IF EXISTS "research_projects_insert_own" ON public.research_projects;
DROP POLICY IF EXISTS "research_projects_update_own" ON public.research_projects;
DROP POLICY IF EXISTS "research_projects_delete_own" ON public.research_projects;
REVOKE INSERT, UPDATE, DELETE ON public.research_projects FROM anon, authenticated;

DROP POLICY IF EXISTS "planetarium_contents_insert_own" ON public.planetarium_contents;
DROP POLICY IF EXISTS "planetarium_contents_update_own" ON public.planetarium_contents;
DROP POLICY IF EXISTS "planetarium_contents_delete_own" ON public.planetarium_contents;
REVOKE INSERT, UPDATE, DELETE ON public.planetarium_contents FROM anon, authenticated;

DROP POLICY IF EXISTS "chat_messages_insert_own" ON public.chat_messages;
DROP POLICY IF EXISTS "chat_messages_update_own" ON public.chat_messages;
DROP POLICY IF EXISTS "chat_messages_delete_own" ON public.chat_messages;
REVOKE INSERT, UPDATE, DELETE ON public.chat_messages FROM anon, authenticated;

DROP POLICY IF EXISTS "documents_insert_own" ON public.documents;
DROP POLICY IF EXISTS "documents_update_own" ON public.documents;
DROP POLICY IF EXISTS "documents_delete_own" ON public.documents;
REVOKE INSERT, UPDATE, DELETE ON public.documents FROM anon, authenticated;

DROP POLICY IF EXISTS "ai_analyses_insert_own" ON public.ai_analyses;
DROP POLICY IF EXISTS "ai_analyses_update_own" ON public.ai_analyses;
DROP POLICY IF EXISTS "ai_analyses_delete_own" ON public.ai_analyses;
REVOKE INSERT, UPDATE, DELETE ON public.ai_analyses FROM anon, authenticated;

DROP POLICY IF EXISTS "agent_results_delete_own" ON public.agent_results;
REVOKE INSERT, UPDATE, DELETE ON public.agent_results FROM anon, authenticated;

DROP POLICY IF EXISTS "saved_editals_delete_own" ON public.saved_editals;
REVOKE INSERT, UPDATE, DELETE ON public.saved_editals FROM anon, authenticated;

-- 3. Fluxo docente: substitui políticas FOR ALL / escrita por SELECT restrito ao dono
DROP POLICY IF EXISTS "teacher_profiles_insert_own" ON public.teacher_profiles;
DROP POLICY IF EXISTS "teacher_profiles_update_own" ON public.teacher_profiles;
REVOKE INSERT, UPDATE, DELETE ON public.teacher_profiles FROM anon, authenticated;

DROP POLICY IF EXISTS "recommendation_feedback_own" ON public.recommendation_feedback;
REVOKE INSERT, UPDATE, DELETE ON public.recommendation_feedback FROM anon, authenticated;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'recommendation_feedback'
       AND policyname = 'recommendation_feedback_select_own'
  ) THEN
    CREATE POLICY "recommendation_feedback_select_own" ON public.recommendation_feedback
      FOR SELECT USING (user_id = auth.uid()::text);
  END IF;
END $$;

DROP POLICY IF EXISTS "saved_opportunities_own" ON public.saved_opportunities;
REVOKE INSERT, UPDATE, DELETE ON public.saved_opportunities FROM anon, authenticated;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'saved_opportunities'
       AND policyname = 'saved_opportunities_select_own'
  ) THEN
    CREATE POLICY "saved_opportunities_select_own" ON public.saved_opportunities
      FOR SELECT USING (user_id = auth.uid()::text);
  END IF;
END $$;

DROP POLICY IF EXISTS "notifications_own" ON public.notifications;
REVOKE INSERT, UPDATE, DELETE ON public.notifications FROM anon, authenticated;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'notifications'
       AND policyname = 'notifications_select_own'
  ) THEN
    CREATE POLICY "notifications_select_own" ON public.notifications
      FOR SELECT USING (user_id = auth.uid()::text);
  END IF;
END $$;

DROP POLICY IF EXISTS "participations_own" ON public.participations;
REVOKE INSERT, UPDATE, DELETE ON public.participations FROM anon, authenticated;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'participations'
       AND policyname = 'participations_select_own'
  ) THEN
    CREATE POLICY "participations_select_own" ON public.participations
      FOR SELECT USING (user_id = auth.uid()::text);
  END IF;
END $$;

-- 4. Documentos e eventos de oportunidades: oculta registros de editais 'rejeitado'
DROP POLICY IF EXISTS "opportunity_documents_select_authenticated" ON public.opportunity_documents;
CREATE POLICY "opportunity_documents_select_authenticated" ON public.opportunity_documents
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.opportunities o
       WHERE o.id = opportunity_id
         AND o.review_status <> 'rejeitado'
    )
  );

DROP POLICY IF EXISTS "opportunity_events_select_authenticated" ON public.opportunity_events;
CREATE POLICY "opportunity_events_select_authenticated" ON public.opportunity_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.opportunities o
       WHERE o.id = opportunity_id
         AND o.review_status <> 'rejeitado'
    )
  );
