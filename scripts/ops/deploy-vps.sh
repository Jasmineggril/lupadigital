#!/usr/bin/env bash
#
# deploy-vps.sh — publica o LUPA Digital numa VPS (Linux + pm2 + nginx).
#
# Quem executa:
#   * o GitHub Actions (.github/workflows/deploy-vps.yml), enviando este script
#     por SSH para a VPS; ou
#   * você, na mão:  bash scripts/ops/deploy-vps.sh [<commit-esperado>]
#
# O que faz, nesta ordem:
#   1. atualiza o repositório para a última versão da branch;
#   2. confere se o código baixado contém o commit que disparou o deploy;
#   3. instala dependências e compila a API e o site;
#   4. publica o site e grava <site>/deploy-sha.txt (é como o workflow verifica);
#   5. reinicia a API com pm2 (com LUPA_GIT_SHA) e espera /api/healthz responder;
#   6. avisa se faltar GROQ_API_KEY — sem ela, nenhuma análise de IA funciona.
#
# O que NÃO faz (de propósito):
#   * não cria nem altera o `.env` (segredos ficam lá, fora do Git);
#   * não aplica migrações do banco (quem aplica é a integração GitHub → Supabase);
#   * não mexe no nginx nem no DNS — veja deploy/vps/LEIA-ME.md.
#
# Configuração: variáveis de ambiente ou /etc/lupadigital/deploy.env. O arquivo
# tem prioridade sobre a variável de ambiente; o que não estiver no arquivo pode
# vir por variável. Lista completa em deploy/vps/LEIA-ME.md.

set -euo pipefail

CONFIG="${LUPA_DEPLOY_CONFIG:-/etc/lupadigital/deploy.env}"

log()  { printf '[deploy-vps] %s\n' "$*"; }
warn() { printf '[deploy-vps] AVISO: %s\n' "$*" >&2; }
# Registro persistente em /var/log: sobrevive a rebuilds do site e é lido pelo
# step de diagnóstico. Se o log estiver vazio é sinal de que ESTE script nunca
# rodu (ex.: a chave SSH tem forced command e o servidor ignora o stdin).
marca() { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*" >> /var/log/lupadigital-deploy.log 2>/dev/null || true; }
die()  {
  printf '[deploy-vps] ERRO: %s\n' "$*" >&2
  marca "ERRO: $*"
  # Sob o GitHub Actions, os logs do job exigem login para serem lidos de
  # fora; a anotação do check-run é pública (repo público). É assim que o
  # motivo exato da falha chega a quem não tem sessão no GitHub.
  if [ -n "${LUPA_CI_ANNOTATIONS:-}" ]; then
    printf '::error title=Deploy na VPS falhou::%s\n' "$*"
  fi
  exit 1
}

# ── 0. Configuração ───────────────────────────────────────────────────────────
if [ -r "$CONFIG" ]; then
  log "configuração: $CONFIG"
  set -a
  # shellcheck disable=SC1090
  . "$CONFIG"
  set +a
else
  warn "sem arquivo de configuração ($CONFIG) — usando valores padrão"
fi

REPO_URL="${LUPA_REPO_URL:-https://github.com/Jasmineggril/lupadigital.git}"
LUPA_DIR="${LUPA_DIR:-/var/www/lupadigital}"
LUPA_BRANCH="${LUPA_BRANCH:-main}"
# Guarda o que veio DE CONFIG antes de aplicar os padrões: se o servidor já
# tem um app de produção (ex.: "lupadigital" na 3005), o deploy herda dele em
# vez de criar um segundo app que ninguém serve.
PORTA_CONFIGURADA="${LUPA_PORT:-}"
APP_CONFIGURADO="${LUPA_APP_NAME:-}"
LUPA_PORT="${LUPA_PORT:-3001}"
LUPA_APP_NAME="${LUPA_APP_NAME:-lupadigital-api}"
LUPA_WEB_ROOT="${LUPA_WEB_ROOT:-}"       # vazio = a própria saída do build do site
LUPA_PUBLIC_URL="${LUPA_PUBLIC_URL:-https://lupadigital.niaundf.cloud}"
LUPA_RESET="${LUPA_RESET:-1}"            # 1 = git reset --hard (padrão de deploy)
EXPECT_SHA="${1:-}"

# Primeiro registro: se /var/log/lupadigital-deploy.log não ganhar esta linha,
# ESTE script nunca rodou na VPS (o stdin não chegou ou outra chave/resposta
# atendeu o SSH). O step de diagnóstico compara.
marca "=== deploy-vps.sh iniciado (args: '${EXPECT_SHA}', exec como uid $(id -u), host $(hostname)) ==="
marca "cwd=$(pwd) CONFIG=$CONFIG LUPA_DIR=$LUPA_DIR"

# ── 1. Ferramentas ────────────────────────────────────────────────────────────
command -v git  >/dev/null 2>&1 || die "git ausente neste servidor"
command -v node >/dev/null 2>&1 || die "Node.js ausente (o projeto pede 22.x)"
command -v curl >/dev/null 2>&1 || die "curl ausente neste servidor"

NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
if [ "$NODE_MAJOR" -lt 22 ]; then
  warn "Node $(node -v) encontrado; o projeto é testado com 22.x"
fi

if command -v pnpm >/dev/null 2>&1; then
  PNPM="pnpm"
elif command -v corepack >/dev/null 2>&1; then
  corepack enable >/dev/null 2>&1 || true
  PNPM="corepack pnpm"
else
  die "pnpm ausente. Instale: npm i -g pnpm@9.15.9  (ou corepack enable)"
fi
log "pnpm: $($PNPM --version 2>/dev/null || echo '?')"

# ── 2. Repositório ────────────────────────────────────────────────────────────
# Git recusa repositório de outro dono quando roda como root ("dubious ownership").
if [ "$(id -u)" = "0" ]; then
  git config --global --add safe.directory "$LUPA_DIR" >/dev/null 2>&1 || true
fi

if [ ! -d "$LUPA_DIR/.git" ]; then
  # Já existe um checkout noutro lugar? Evita clonar uma cópia nova em cima.
  candidato=""
  for dir in /var/www/lupadigital /opt/lupadigital /srv/lupadigital /root/lupadigital /home/*/lupadigital; do
    if [ -d "$dir/.git" ]; then candidato="$dir"; break; fi
  done
  if [ -n "$candidato" ]; then
    LUPA_DIR="$candidato"
    log "repositório encontrado em $LUPA_DIR"
  else
    log "clonando $REPO_URL em $LUPA_DIR"
    mkdir -p "$(dirname "$LUPA_DIR")"
    git clone --branch "$LUPA_BRANCH" "$REPO_URL" "$LUPA_DIR"
  fi
fi

cd "$LUPA_DIR"
[ "$(id -u)" = "0" ] && git config --global --add safe.directory "$LUPA_DIR" >/dev/null 2>&1 || true

log "atualizando $LUPA_BRANCH"
git fetch --quiet origin "$LUPA_BRANCH"
if [ "$LUPA_RESET" = "1" ]; then
  # reset --hard descarta mudanças LOCAIS do servidor (o .env é não rastreado e fica intacto).
  git checkout --quiet "$LUPA_BRANCH" ||
    die "não consegui trocar para $LUPA_BRANCH em $LUPA_DIR (mudanças locais no caminho?)"
  git reset --quiet --hard "origin/$LUPA_BRANCH"
else
  git checkout --quiet "$LUPA_BRANCH" ||
    die "não consegui trocar para $LUPA_BRANCH em $LUPA_DIR"
  git pull --ff-only --quiet ||
    die "git pull falhou (há mudanças locais?). Use LUPA_RESET=1 ou resolva na mão em $LUPA_DIR"
fi

SHA="$(git rev-parse HEAD)"
log "commit do repositório: $SHA"
marca "repositório em $SHA (esperado: '${EXPECT_SHA:-nenhum}')"

# ── 3. O código contém o commit que disparou o deploy? ────────────────────────
if [ -n "$EXPECT_SHA" ]; then
  if ! git cat-file -e "${EXPECT_SHA}^{commit}" 2>/dev/null; then
    die "o commit $EXPECT_SHA não existe em $LUPA_BRANCH (o fetch falhou ou a branch mudou)"
  fi
  if git merge-base --is-ancestor "$EXPECT_SHA" "$SHA"; then
    log "ok: o servidor está em um código que já contém $EXPECT_SHA"
  else
    die "o servidor está em $SHA, que NÃO contém o commit pedido ($EXPECT_SHA)"
  fi
fi

# ── 4. Compilar ───────────────────────────────────────────────────────────────
if [ -f .env ]; then
  grep -Eq '^(GROQ_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY)=..' .env ||
    warn "nenhuma chave de IA (GROQ_API_KEY/OPENAI_API_KEY/GEMINI_API_KEY) em $LUPA_DIR/.env — /api/readyz/deep vai falhar e nenhuma análise funciona"
else
  warn "sem .env na raiz — o site vai nascer sem Supabase configurado"
fi

log "instalando dependências"
$PNPM install --frozen-lockfile --prod=false

log "compilando a API"
$PNPM --filter @workspace/api-server run build

log "compilando o site"
$PNPM --filter @workspace/lupa-publica run build

# ── 5. Publicar o site ────────────────────────────────────────────────────────
BUILD_WEB="$LUPA_DIR/artifacts/lupa-publica/dist/public"
[ -d "$BUILD_WEB" ] || die "build do site não gerou $BUILD_WEB"
WEB_ROOT="${LUPA_WEB_ROOT:-$BUILD_WEB}"

# De onde o nginx SERVE o site é a referência: se o build ficar noutro lugar,
# o deploy "passa" no servidor e o público continua vendo o site antigo.
nginx_root_detectado() {
  command -v nginx >/dev/null 2>&1 || return 0
  nginx -T 2>/dev/null | awk '
    /server_name/          { site = ($0 ~ /lupadigital/) }
    site && $1 == "root"   { sub(/;$/, "", $2); print $2; exit }'
}
root_nginx="$(nginx_root_detectado)"
if [ -n "$root_nginx" ] && [ "$root_nginx" != "$WEB_ROOT" ]; then
  die "o nginx serve o site de $root_nginx, mas o build ficou em $WEB_ROOT. Defina LUPA_WEB_ROOT=$root_nginx em $CONFIG (ou aponte o root do nginx para $WEB_ROOT) e rode de novo."
fi

if [ "$WEB_ROOT" != "$BUILD_WEB" ]; then
  command -v rsync >/dev/null 2>&1 || die "LUPA_WEB_ROOT ($WEB_ROOT) difere do build e rsync não está instalado"
  log "publicando o site em $WEB_ROOT"
  rsync -a --delete "$BUILD_WEB/" "$WEB_ROOT/"
else
  log "site publicado em $WEB_ROOT"
fi

printf '%s\n' "$SHA" > "$WEB_ROOT/deploy-sha.txt"
marca "deploy-sha.txt escrito em $WEB_ROOT/deploy-sha.txt (mtime: $(date -u +%FT%TZ))"

# Confirmação de ponta a ponta: é como o workflow sabe que publicou. Obrigatória —
# sem URL pública o deploy não tem como se confirmar e ficaria "verde" às cegas.
[ -n "$LUPA_PUBLIC_URL" ] ||
  die "LUPA_PUBLIC_URL está vazia (confira $CONFIG) — sem ela o deploy não pode confirmar que o site publicou"
# Contexto que vira anotação pública no Actions: se a conferência externa
# reprovar, dá para comparar a URL usada aqui com o que o público vê.
if [ -n "${LUPA_CI_ANNOTATIONS:-}" ]; then
  printf '::notice title=Deploy VPS::SHA=%s URL=%s WEB_ROOT=%s nginx_root=%s\n' \
    "$SHA" "$LUPA_PUBLIC_URL" "$WEB_ROOT" "${root_nginx:-não detectado}"
fi
log "confirmando em $LUPA_PUBLIC_URL/deploy-sha.txt"
publicado="$(curl -fsS --max-time 10 "$LUPA_PUBLIC_URL/deploy-sha.txt" 2>/dev/null || true)"
if [ "$publicado" != "$SHA" ]; then
  die "o nginx não está servindo $WEB_ROOT (esperava $SHA em $LUPA_PUBLIC_URL/deploy-sha.txt, veio: '${publicado:-nada}'). Confira com: nginx -T | grep root"
fi
log "confirmado: $LUPA_PUBLIC_URL publica $SHA"

# ── 6. Reiniciar a API ────────────────────────────────────────────────────────
command -v pm2 >/dev/null 2>&1 || die "pm2 ausente. Instale: npm i -g pm2 && pm2 startup"

ECOSYSTEM="$LUPA_DIR/deploy/vps/ecosystem.config.cjs"
[ -f "$ECOSYSTEM" ] || die "configuração do pm2 não encontrada: $ECOSYSTEM"

# Sem app/porta configurados explicitamente, herda do app de produção que já
# roda no pm2. Sem isso o deploy criaria um SEGUNDO app ("lupadigital-api",
# porta 3001) enquanto o nginx continua servindo outro ("lupadigital", 3005):
# o site até atualiza, mas /api/healthz continua com o processo antigo.
if [ -z "$APP_CONFIGURADO" ] || [ -z "$PORTA_CONFIGURADA" ]; then
  detectado="$(pm2 jlist 2>/dev/null | node -e '
    let d = "";
    process.stdin.on("data", c => d += c).on("end", () => {
      try {
        const apps = JSON.parse(d).filter(a => /lupa/i.test(a.name || ""));
        if (!apps.length) return;
        const a = apps[0];
        const env = (a.pm2_env && a.pm2_env.env) || {};
        const porta = env.LUPA_PORT || env.PORT || (a.pm2_env && a.pm2_env.port) || "";
        console.log(a.name + " " + porta);
      } catch (e) { /* sem pm2 ou JSON estranho: fica no padrão */ }
    });')" || true
  if [ -n "$detectado" ]; then
    nome_detectado="$(printf '%s' "$detectado" | cut -d' ' -f1)"
    porta_detectada="$(printf '%s' "$detectado" | cut -d' ' -f2)"
    if [ -z "$APP_CONFIGURADO" ] && [ -n "$nome_detectado" ]; then
      log "app herdado do pm2: $nome_detectado (não configurado em $CONFIG)"
      LUPA_APP_NAME="$nome_detectado"
    fi
    if [ -z "$PORTA_CONFIGURADA" ] && [ -n "$porta_detectada" ]; then
      log "porta herdada do pm2: $porta_detectada (não configurada em $CONFIG)"
      LUPA_PORT="$porta_detectada"
    fi
  fi
fi

log "reiniciando a API (porta $LUPA_PORT, app $LUPA_APP_NAME)"
export LUPA_GIT_SHA="$SHA"
export LUPA_PORT
export LUPA_APP_NAME
pm2 startOrReload "$ECOSYSTEM" --update-env ||
  die "pm2 não conseguiu subir a API (veja: pm2 logs $LUPA_APP_NAME)"
pm2 save >/dev/null 2>&1 || true
marca "pm2 recarregado (app $LUPA_APP_NAME, LUPA_GIT_SHA=$SHA exportado no shell)"

# ── 7. Esperar a API responder ────────────────────────────────────────────────
ok=""
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "http://127.0.0.1:${LUPA_PORT}/api/healthz" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 2
done

if [ -z "$ok" ]; then
  warn "últimos registros da API:"
  pm2 logs "$LUPA_APP_NAME" --nostream --lines 40 2>/dev/null || true
  die "a API não respondeu em http://127.0.0.1:${LUPA_PORT}/api/healthz"
fi

# ── 8. Resumo ─────────────────────────────────────────────────────────────────
marca "=== deploy CONCLUÍDO: $SHA ==="
log "──────────────────────────────────────────────"
log "deploy concluído: $SHA"
log "site:   $WEB_ROOT"
log "API:    http://127.0.0.1:${LUPA_PORT}/api/healthz"
deep="$(curl -fsS --max-time 15 "$LUPA_PUBLIC_URL/api/readyz/deep" 2>/dev/null || true)"
if printf '%s' "$deep" | grep -q '"ai":{ *"ok":false'; then
  warn "a IA está DESATIVADA neste servidor — adicione GROQ_API_KEY ao .env e rode de novo"
elif printf '%s' "$deep" | grep -q '"status":"ok"'; then
  log "readyz/deep: ok (banco e IA)"
else
  warn "readyz/deep não respondeu: $deep"
fi
log "──────────────────────────────────────────────"
