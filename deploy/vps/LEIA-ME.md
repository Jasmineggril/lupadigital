# LUPA Digital na VPS do NIAUnDF — guia de implantação

O LUPA está publicado em **duas** Vercel/Supabase e nesta VPS:

|                   | endereço                                      | quem publica                          |
| ----------------- | --------------------------------------------- | ------------------------------------- |
| Produção (Vercel) | `lupa-digital.vercel.app`                     | push na `main` (integração da Vercel) |
| VPS do NIAUnDF    | `lupadigital.niaundf.cloud` (179.236.225.248) | **GitHub Actions → `deploy-vps.yml`** |

As duas usam o **mesmo banco e as mesmas contas** (Supabase). Quem aplica
migração é a integração GitHub → Supabase; **nunca** ligue
`LUPA_RUN_MIGRATIONS_ON_START` aqui.

## Como funciona o deploy

```
push na main
   └─ Node.js CI (testes)  ──passou──▶  Deploy LUPA Digital (VPS)
                                            │ SSH: scripts/ops/deploy-vps.sh
                                            ▼
                              VPS: git pull → pnpm install → build
                                   → publica o site → pm2 restart da API
                                   → grava <site>/deploy-sha.txt
                                            │
                                            ▼
                     o workflow espera o site confirmar o commit publicado
```

Arquivos:

| arquivo                             | papel                                      |
| ----------------------------------- | ------------------------------------------ |
| `.github/workflows/deploy-vps.yml`  | dispara depois do CI e confere se publicou |
| `scripts/ops/deploy-vps.sh`         | o que roda **dentro** da VPS               |
| `deploy/vps/ecosystem.config.cjs`   | processo da API no pm2                     |
| `deploy/vps/nginx-lupadigital.conf` | site estático + `/api` → API               |

---

## Instalação (uma vez)

### 1. DNS — já feito

`lupadigital.niaundf.cloud` → `A 179.236.225.248` (mesmo IP do `niaundf.cloud`).

### 2. Ferramentas no servidor

```bash
node -v          # precisa ser 22.x
npm i -g pnpm@9.15.9 pm2
pm2 startup     # e o comando que ele imprimir
nginx -v
```

### 3. Código e `.env`

```bash
git clone https://github.com/Jasmineggril/lupadigital.git /var/www/lupadigital
cd /var/www/lupadigital
cp .env.example .env && nano .env     # chmod 600 .env
```

Copie do painel da Vercel (Settings → Environment Variables) — **todos**:

| variável                                                   | obrigatória        | nota                                                                   |
| ---------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------- |
| `GROQ_API_KEY`                                             | **sim, para a IA** | sem ela `/api/readyz/deep` responde 503 e **nenhuma análise funciona** |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL` | sim                | service role: só no servidor                                           |
| `DATABASE_URL`                                             | sim                | pooler `*.pooler.supabase.com:6543`                                    |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`              | sim                | entram no bundle do site no **build**                                  |
| `ALLOWED_ORIGINS`                                          | não                | o próprio domínio já é aceito                                          |
| `CRON_SECRET`                                              | não                | deixe vazio: a Vercel já coleta uma vez por dia                        |
| `LUPA_RUN_MIGRATIONS_ON_START`                             | não                | **nunca** ligar aqui                                                   |

O `.env` é lido pela API na hora de subir (`src/load-env.ts`) e pelo build do
site (Vite). Não é rastreado pelo Git: os deploys nunca apagam.

### 4. Configuração do deploy

`/etc/lupadigital/deploy.env` (sem segredos — segredos ficam só no `.env`):

```bash
LUPA_DIR=/var/www/lupadigital
LUPA_BRANCH=main
LUPA_PORT=3001                      # tem de bater com proxy_pass do nginx
LUPA_APP_NAME=lupadigital-api
LUPA_PUBLIC_URL=https://lupadigital.niaundf.cloud
# Só se o nginx servir o site de OUTRO diretório (confira com: nginx -T | grep root)
# LUPA_WEB_ROOT=/caminho/que/o/nginx/serve
```

Para achar o que já está em uso antes de decidir:

```bash
nginx -T | grep -E "server_name|root |proxy_pass"     # porta da API e root do site
pm2 ls && pm2 env 0 | grep -E "PORT|NODE_ENV"         # processo atual, se houver
```

### 5. nginx e HTTPS

```bash
sudo cp deploy/vps/nginx-lupadigital.conf /etc/nginx/sites-available/lupadigital
sudo ln -s /etc/nginx/sites-available/lupadigital /etc/nginx/sites-enabled/
sudo certbot --nginx -d lupadigital.niaundf.cloud
sudo nginx -t && sudo systemctl reload nginx
```

> O `root` do exemplo é `/var/www/lupadigital/artifacts/lupa-publica/dist/public`
> (saída do build). Se o site for servido de outro lugar, mude o `root` **ou**
> defina `LUPA_WEB_ROOT` — o deploy confere isso e **falha** se o nginx estiver
> publicando de outro diretório.

### 6. Chave SSH e segredos do GitHub

```bash
# no SEU computador
ssh-keygen -t ed25519 -f lupa-deploy -N ""
ssh-copy-id -i lupa-deploy.pub root@lupadigital.niaundf.cloud   # ou cole na mão em ~/.ssh/authorized_keys

# known_hosts (valor do secret VPS_KNOWN_HOSTS)
ssh-keyscan -t ed25519 lupadigital.niaundf.cloud
```

No repositório: **Settings → Secrets and variables → Actions**

| secret                | conteúdo                                                          |
| --------------------- | ----------------------------------------------------------------- |
| `VPS_SSH_PRIVATE_KEY` | conteúdo de `lupa-deploy` (sem comentários; o workflow tira `\r`) |
| `VPS_KNOWN_HOSTS`     | a linha do `ssh-keyscan`                                          |

Sem esses dois segredos o workflow **falha avisando o que falta** — ele não
finge mais que publicou.

> **Chave restrita (opcional).** Se o `authorized_keys` tiver
> `command="/caminho/do/script"`, a VPS ignora o comando enviado pelo workflow e
> roda o script dela. Nesse caso o script precisa ser o mesmo
> `scripts/ops/deploy-vps.sh` (atualize-o com `git pull`), senão o deploy volta
> a não acontecer.

### 7. Supabase: permitir este domínio

**Supabase → Authentication → URL Configuration → Redirect URLs**, acrescentar:

```
https://lupadigital.niaundf.cloud/**
```

Sem isso, cadastro e recuperação de senha mandam a pessoa para a Vercel.

---

## Rodando o deploy

**Automático:** push na `main` com o CI verde dispara `Deploy LUPA Digital (VPS)`.

**Na mão (servidor):**

```bash
cd /var/www/lupadigital && bash scripts/ops/deploy-vps.sh
```

**Na mão (GitHub):** Actions → _Deploy LUPA Digital (VPS)_ → Run workflow.

## Conferindo

```bash
curl -fsS https://lupadigital.niaundf.cloud/deploy-sha.txt   # commit publicado
curl -fsS https://lupadigital.niaundf.cloud/api/healthz      # status ok + version
curl -fsS https://lupadigital.niaundf.cloud/api/readyz       # banco ok
curl -fsS https://lupadigital.niaundf.cloud/api/readyz/deep  # banco + IA (precisa de 200)
```

`/api/readyz/deep` com `"ai":{"ok":false}` e a mensagem _"Nenhuma chave de
provedor de IA configurada"_ → falta `GROQ_API_KEY` no `.env`; reinicie com
`bash scripts/ops/deploy-vps.sh` depois de editar.

## Sintomas e causas

Todo deploy que falha publica o relatório completo do servidor em
**`https://github.com/Jasmineggril/lupadigital/blob/deploy-diag/diagnostico-vps.md`**
(branch `deploy-diag`, arquivo novo a cada falha — legível sem login no GitHub;
os logs e o step summary do Actions exigem sessão).

| sintoma                                                                    | causa provável                                                                                                        | correção                                                                                                        |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| job verde, site antigo                                                     | (caso antigo) SSH sem comando nenhum                                                                                  | já corrigido: o workflow envia o script e confere `deploy-sha.txt`                                              |
| job vermelho: "segredos ausentes"                                          | `VPS_SSH_PRIVATE_KEY`/`VPS_KNOWN_HOSTS` não cadastrados                                                               | §6                                                                                                              |
| job vermelho: "SSH não conectou na VPS" (timeout na porta 22)              | fail2ban/iptables banindo os runners do GitHub, ou sshd fora — de outras máquinas a porta responde normalmente        | `ufw status`/`fail2ban-client status` na VPS, liberar o IP; se o sshd caiu, `systemctl status ssh`              |
| job vermelho: "o código da main não está publicado"                        | build da VPS não publicou o bundle esperado (deploy não rodou, ou node/pnpm divergentes mudaram o hash)               | conferir qual `assets/index-*.js` o site serve × o do nosso build; ver _Deploy concorrente na VPS_ abaixo       |
| check falha mas o site muda sozinho, e `/api/healthz` não mostra `version` | **deploy do Enomoto** via forced command na chave SSH (confirmado em 2026-12-30) — roda git pull + build + pm2 reload | conviver (o check por bundle cobre) ou Opção A: ele acrescenta `deploy-sha.txt` + `LUPA_GIT_SHA` no script dele |
| job vermelho: "pm2 ausente" / "pnpm ausente"                               | servidor sem ferramentas                                                                                              | §2                                                                                                              |
| análises falham                                                            | sem `GROQ_API_KEY`                                                                                                    | §3 + reiniciar                                                                                                  |
| login manda para a Vercel                                                  | Redirect URLs do Supabase                                                                                             | §7                                                                                                              |
| `/api` 502                                                                 | API caiu ou porta errada                                                                                              | `pm2 logs lupadigital-api`, bater `LUPA_PORT` com o nginx                                                       |

## Deploy concorrente na VPS (causa raiz confirmada)

**Confirmado em 2026-12-30 pelo relatório da branch `deploy-diag`** (run 52670386994):
a chave SSH do deploy tem um _forced command_ — o servidor **ignora** o
`bash -s` do workflow e roda um script próprio, que faz `git pull` + build
completo + `pm2 reload` do app **`lupadigital`** na porta **3005**. Evidência
direta do relatório:

```
> pnpm run typecheck && pnpm -r --if-present run build
[PM2] Applying action reloadProcessId on app [lupadigital]
curl: (7) Failed to connect to 127.0.0.1 port 3005
Deploy concluído: e3e712e ...
```

Consequências observadas (todas explicadas):

- o step _Publica (SSH)_ "passa" em ~35 s (é o build concorrente, não o nosso script);
- `/deploy-sha.txt` nunca existe no ar (o script concorrente não o escreve);
- os mtimes do site mudam a cada conexão SSH (todo SSH dispara o build);
- `/api/healthz` não mostra `version` (o pm2 do concorrente não recebe `LUPA_GIT_SHA`).

**Como o pipeline convive com isso (em vigor):** o check não depende mais do
`deploy-sha.txt`. O workflow compila o site no próprio runner e confere se o
servidor serve o **mesmo bundle** (`assets/index-<hash>.js`) — o Vite é
determinístico, mesmo `pnpm-lock.yaml` ⇒ mesmo hash. O step _Publica (SSH)_
continua sendo o gatilho: é ele que dispara o build do Enomoto na VPS. O
`deploy-sha.txt` e o `version` no `healthz` só entram quando o script do
Enomoto passar a escrevê-los (Opção A abaixo).

**Opção A — coordenar com o Enomoto (completa a ponta a ponta):** pedir para
ele acrescentar no final do script dele:

```bash
git rev-parse HEAD > <root-do-nginx>/deploy-sha.txt   # caminho servido pelo nginx
# e exportar LUPA_GIT_SHA=$(git rev-parse HEAD) ao pm2 (startOrReload --update-env)
```

**Opção B — normalizar a chave (nosso script assume o deploy):**

```bash
grep -n 'command=' ~/.ssh/authorized_keys        # acha a linha do forced command
# edite a linha removendo o trecho command="..."  (ou remova a chave inteira)
nano ~/.ssh/authorized_keys
# valide: o SSH comum deve passar a executar o que o cliente pedir
```

Depois disso o `scripts/ops/deploy-vps.sh` assume o deploy: ele **detecta sozinho**
o app (`lupadigital`) e a porta (3005) que já rodam no pm2 — sem criar um
segundo processo —, grava `deploy-sha.txt`, exporta `LUPA_GIT_SHA` e confirma
ponta a ponta. Valores manuais (se preferir fixar): `LUPA_APP_NAME=lupadigital`
e `LUPA_PORT=3005` em `/etc/lupadigital/deploy.env`.

**Atenção:** remover o forced command desativa o deploy do Enomoto — combine
antes com ele qual dos dois passa a ser o oficial.

## Fora do escopo deste pacote

- **Backup do banco**: o mesmo da Vercel — ver `docs/operacao/seguranca-e-recuperacao.md`.
- **Coleta de editais**: continua sendo a Vercel (`CRON_SECRET` vazio aqui).
- **Docker**: existe outra via, testada, em `deploy/ciia/` (Caddy em vez de nginx).
