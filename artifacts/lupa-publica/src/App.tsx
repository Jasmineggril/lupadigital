/**
 * @file App.tsx
 * @description Ponto de entrada da aplicação LUPA Digital.
 *
 * Responsabilidades deste arquivo:
 * - Inicializa os provedores globais (React Query, AuthProvider, TooltipProvider)
 * - Declara todas as rotas da aplicação via Wouter (roteador leve, ~2kb)
 * - Aplica ProtectedRoute nas páginas que exigem autenticação
 * - Garante scroll para o topo a cada mudança de rota (ScrollToTop)
 *
 * Estrutura da árvore de componentes:
 *   App
 *   └── QueryClientProvider (cache de dados server-side)
 *       └── AuthProvider (sessão Supabase Auth)
 *           └── TooltipProvider (acessibilidade de tooltips Radix)
 *               └── WouterRouter (base = BASE_URL do Vite)
 *                   └── Router (Navbar + Switch de rotas + Footer)
 *
 * Rotas protegidas (requerem login): /niasci/*, /dashboard, /timeline
 * Rotas públicas: /, /testar, /historico, /como-funciona, /sobre, /faq, etc.
 */

import React, { Suspense, useEffect } from "react";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";

import { Navbar } from "@/components/layout/navbar";
import { Footer } from "@/components/layout/footer";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AuthProvider } from "@/lib/auth";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { SessionExpiredBanner } from "@/components/lupa/SessionExpiredBanner";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import { getSupabaseSessionToken } from "@/lib/supabase";

// Configura o cliente API gerado para enviar JWT Supabase em todas as chamadas autenticadas.
// Deve ser chamado antes de qualquer hook/mutation que use customFetch.
setAuthTokenGetter(getSupabaseSessionToken);

/**
 * Componente auxiliar que rola a janela para o topo sempre que a rota muda.
 * Usa behavior: "instant" para evitar animação suave entre páginas (UX mais ágil).
 * Retorna null pois não renderiza nenhum elemento visual.
 */
function ScrollToTop() {
  const [location] = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [location]);
  return null;
}

// Importações por rota para reduzir o bundle inicial.
const NotFound = React.lazy(() => import("@/pages/not-found"));
const Home = React.lazy(() => import("@/pages/home"));
const Historico = React.lazy(() => import("@/pages/historico"));
const Glossario = React.lazy(() => import("@/pages/glossario"));
const Aprender = React.lazy(() => import("@/pages/aprender"));
const NiasciHub = React.lazy(() => import("@/pages/niasci"));
const ELattes = React.lazy(() => import("@/pages/elattes"));
const Artigos = React.lazy(() => import("@/pages/artigos"));
const Projetos = React.lazy(() => import("@/pages/projetos"));
const Planetario = React.lazy(() => import("@/pages/planetario"));
const Assistente = React.lazy(() => import("@/pages/assistente"));
const TestarIA = React.lazy(() => import("@/pages/testar"));
const Editais = React.lazy(() => import("@/pages/editais"));
const ComoFunciona = React.lazy(() => import("@/pages/como-funciona"));
const Sobre = React.lazy(() => import("@/pages/sobre"));
const Tecnologias = React.lazy(() => import("@/pages/tecnologias"));
const ImpactoSocial = React.lazy(() => import("@/pages/impacto-social"));
const FAQ = React.lazy(() => import("@/pages/faq"));
const Contato = React.lazy(() => import("@/pages/contato"));
const Privacidade = React.lazy(() => import("@/pages/privacidade"));
const Compartilhado = React.lazy(() => import("@/pages/compartilhado"));
const Login = React.lazy(() => import("@/pages/login"));
const Cadastro = React.lazy(() => import("@/pages/cadastro"));
const Planos = React.lazy(() => import("@/pages/planos"));
const Verificacao = React.lazy(() => import("@/pages/verificacao"));
const Dashboard = React.lazy(() => import("@/pages/dashboard"));
const Timeline = React.lazy(() => import("@/pages/timeline"));
const EsqueciSenha = React.lazy(() => import("@/pages/esqueci-senha"));
const RedefinirSenha = React.lazy(() => import("@/pages/redefinir-senha"));
const Inicio = React.lazy(() => import("@/pages/docente/inicio"));
const Oportunidades = React.lazy(() => import("@/pages/docente/oportunidades"));
const OportunidadeDetalhe = React.lazy(() => import("@/pages/docente/oportunidade"));
const Recomendacoes = React.lazy(() => import("@/pages/docente/recomendacoes"));
const Salvos = React.lazy(() => import("@/pages/docente/salvos"));
const Avisos = React.lazy(() => import("@/pages/docente/avisos"));
const Perfil = React.lazy(() => import("@/pages/docente/perfil"));
const Configuracoes = React.lazy(() => import("@/pages/docente/configuracoes"));
const Admin = React.lazy(() => import("@/pages/docente/admin"));
const Participacoes = React.lazy(() => import("@/pages/participar"));
const ParticipacaoDetalhe = React.lazy(() => import("@/pages/participar-detalhe"));

/**
 * Instância singleton do cliente React Query.
 * Centraliza o cache de dados server-side e a re-validação automática.
 * Configuração padrão (staleTime: 0, refetchOnWindowFocus: true).
 */
const queryClient = new QueryClient();

/**
 * Componente interno de roteamento da aplicação.
 * Envolve todo o conteúdo com Navbar (topo) e Footer (rodapé).
 * O Switch do Wouter renderiza apenas a primeira rota que der match.
 *
 * Convenção de ProtectedRoute: qualquer rota que exige login usa
 * <ProtectedRoute><Componente /></ProtectedRoute> diretamente no JSX da rota.
 */
function Router() {
  return (
    <div className="flex flex-col min-h-[100dvh]">
      <ScrollToTop />
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Pular para o conteúdo
      </a>
      <Navbar />
      <SessionExpiredBanner />
      <main id="conteudo" className="flex-1 flex flex-col">
        <ErrorBoundary>
          <Suspense fallback={<div role="status" className="flex-1 grid place-items-center p-8 text-sm text-slate-700">Carregando…</div>}>
          <Switch>
            {/* ── Páginas públicas ──────────────────────────────────────── */}
            <Route path="/" component={Home} />
            <Route path="/testar" component={TestarIA} />
            <Route path="/historico" component={Historico} />

            {/* ── Hub NIASci (público) + módulos (protegidos) ───────────── */}
            <Route path="/niasci/editais">
              <ProtectedRoute><Editais /></ProtectedRoute>
            </Route>
            <Route path="/niasci/elattes">
              <ProtectedRoute><ELattes /></ProtectedRoute>
            </Route>
            <Route path="/niasci/artigos">
              <ProtectedRoute><Artigos /></ProtectedRoute>
            </Route>
            <Route path="/niasci/projetos">
              <ProtectedRoute><Projetos /></ProtectedRoute>
            </Route>
            <Route path="/niasci/planetario">
              <ProtectedRoute><Planetario /></ProtectedRoute>
            </Route>
            <Route path="/niasci/assistente">
              <ProtectedRoute><Assistente /></ProtectedRoute>
            </Route>
            <Route path="/niasci" component={NiasciHub} />

            {/* ── Páginas institucionais ────────────────────────────────── */}
            <Route path="/aprender" component={Aprender} />
            <Route path="/glossario" component={Glossario} />
            <Route path="/como-funciona" component={ComoFunciona} />
            <Route path="/sobre" component={Sobre} />
            <Route path="/tecnologias" component={Tecnologias} />
            <Route path="/impacto-social" component={ImpactoSocial} />
            <Route path="/faq" component={FAQ} />
            <Route path="/contato" component={Contato} />
            <Route path="/privacidade" component={Privacidade} />

            {/* ── Compartilhamento público de resultados ────────────────── */}
            <Route path="/compartilhado/:token" component={Compartilhado} />

            {/* ── Autenticação ──────────────────────────────────────────── */}
            <Route path="/login" component={Login} />
            <Route path="/cadastro" component={Cadastro} />
            <Route path="/planos" component={Planos} />
            <Route path="/verificacao" component={Verificacao} />
            <Route path="/esqueci-senha" component={EsqueciSenha} />
            <Route path="/redefinir-senha" component={RedefinirSenha} />

            {/* ── Fluxo docente: oportunidades e recomendações ──────────── */}
            <Route path="/oportunidades" component={Oportunidades} />
            <Route path="/oportunidades/:id" component={OportunidadeDetalhe} />
            <Route path="/inicio">
              <ProtectedRoute><Inicio /></ProtectedRoute>
            </Route>
            <Route path="/recomendacoes">
              <ProtectedRoute><Recomendacoes /></ProtectedRoute>
            </Route>
            <Route path="/salvos">
              <ProtectedRoute><Salvos /></ProtectedRoute>
            </Route>
            <Route path="/perfil">
              <ProtectedRoute><Perfil /></ProtectedRoute>
            </Route>
            <Route path="/avisos">
              <ProtectedRoute><Avisos /></ProtectedRoute>
            </Route>
            <Route path="/configuracoes">
              <ProtectedRoute><Configuracoes /></ProtectedRoute>
            </Route>
            <Route path="/participar">
              <ProtectedRoute><Participacoes /></ProtectedRoute>
            </Route>
            <Route path="/participar/:id">
              <ProtectedRoute><ParticipacaoDetalhe /></ProtectedRoute>
            </Route>
            <Route path="/admin">
              <ProtectedRoute adminOnly><Admin /></ProtectedRoute>
            </Route>

            {/* ── Área do usuário (protegidas) ──────────────────────────── */}
            <Route path="/dashboard">
              <ProtectedRoute><Dashboard /></ProtectedRoute>
            </Route>
            <Route path="/timeline">
              <ProtectedRoute><Timeline /></ProtectedRoute>
            </Route>

            {/* ── Fallback 404 ──────────────────────────────────────────── */}
            <Route component={NotFound} />
          </Switch>
          </Suspense>
        </ErrorBoundary>
      </main>
      <Footer />
    </div>
  );
}

/**
 * Componente raiz da aplicação.
 *
 * Cadeia de provedores (de fora para dentro):
 * 1. QueryClientProvider — fornece o cache React Query a toda a árvore
 * 2. AuthProvider — fornece o contexto de autenticação Supabase (useAuth)
 * 3. TooltipProvider — necessário para os tooltips acessíveis do Radix UI
 * 4. WouterRouter — configura o base path vindo do Vite (BASE_URL)
 *    O .replace(/\/$/, "") remove a barra final para compatibilidade com Wouter
 */
function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
          {/* Toaster fica fora do Router para sobrepor qualquer página */}
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
