/**
 * deploy/vps/ecosystem.config.cjs — processo da API do LUPA Digital no pm2.
 *
 * Usado por scripts/ops/deploy-vps.sh (pm2 startOrReload ... --update-env).
 * Os segredos NÃO estão aqui: a API lê o `.env` da raiz do repositório sozinha
 * (artifacts/api-server/src/load-env.ts), então basta manter aquele arquivo
 * preenchido no servidor.
 *
 * Variáveis que o deploy define antes de chamar o pm2:
 *   LUPA_PORT      porta da API (padrão 3001) — tem de bater com o proxy_pass do nginx
 *   LUPA_APP_NAME  nome do processo no pm2 (padrão lupadigital-api)
 *   LUPA_GIT_SHA   commit publicado; aparece em /api/healthz para conferência
 */

const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..", "..");
const port = Number(process.env.LUPA_PORT || 3001);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`LUPA_PORT inválido: "${process.env.LUPA_PORT}"`);
}

module.exports = {
  apps: [
    {
      name: process.env.LUPA_APP_NAME || "lupadigital-api",
      cwd: path.join(repoRoot, "artifacts", "api-server"),
      script: "dist/index.mjs",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      min_uptime: "30s",
      max_restarts: 20,
      max_memory_restart: "800M",
      // tempo para o processo encerrar com controle (o servidor fecha com código 1)
      kill_timeout: 15000,
      env: {
        NODE_ENV: "production",
        PORT: String(port),
        LUPA_GIT_SHA: process.env.LUPA_GIT_SHA || "",
      },
    },
  ],
};
