---
id: installation-troubleshooting
title: Instalação Local e Troubleshooting
description: Instale o ZeroMTTR localmente com Node.js, pnpm e Docker Compose e resolva os problemas mais comuns de configuração.
slug: /installation-troubleshooting
---

# Instalação Local e Troubleshooting

## Requisitos

- **Node.js 24 LTS**
- **pnpm 12+**
- **Docker & Docker Compose v2.40+**

## Subindo o ambiente local

```bash
# 1. Copiar o modelo de variáveis de ambiente
cp .env.prod.template .env

# 2. (Opcional para Modo Replay; obrigatório para Modo Live)
# Edite o .env e escolha o provedor de IA (LLM_PROVIDER: gemini, openai,
# openai-compatible, openrouter, groq, deepseek, ollama, vllm ou anthropic),
# além das credenciais reais (LLM_API_KEY, GITHUB_TOKEN, RESEND_API_KEY,
# ON_CALL_ENGINEER_EMAIL) e tokens de segurança (MCP_AUTH_TOKEN,
# GRAFANA_WEBHOOK_TOKEN, DASHBOARD_API_TOKEN, SETTINGS_ADMIN_TOKEN e
# DECISION_HMAC_SECRET). Deixe LLM_MODEL e LLM_FALLBACK_MODEL vazios para usar
# os padrões do provedor selecionado (ou informe modelos compatíveis; ao trocar
# o LLM_PROVIDER, modelos salvos anteriormente no SQLite são resetados
# automaticamente para o novo provedor). Para gateways customizados ou
# Ollama/vLLM via Docker, informe uma LLM_BASE_URL acessível do contêiner
# (ex.: http://ollama:11434/v1 como serviço Compose ou IP/host acessível; no
# Linux Docker Engine, host.docker.internal só funciona se extra_hosts com
# host-gateway for configurado no serviço orchestrator).

# 3. Instalar dependências
pnpm install --frozen-lockfile

# 4. Validar qualidade do workspace (formatação, lint, tipos, testes e build)
pnpm run check:workspace

# 5. Subir toda a stack (Observabilidade LGTM + ZeroMTTR + Manual)
docker compose up -d --build
```

## Endereços locais

| Serviço                               | URL                         |
| :------------------------------------ | :-------------------------- |
| **War Room Dashboard**                | `http://localhost:4200`     |
| **Manual de Instruções (Docusaurus)** | `http://localhost:4300`     |
| **Grafana**                           | `http://localhost:3000`     |
| **Prometheus**                        | `http://localhost:9090`     |
| **Servidor MCP**                      | `http://localhost:8000/mcp` |

## Rodando scripts CLI no host

O projeto oferece scripts auxiliares em `scripts/` para tarefas pontuais via terminal:

- `./scripts/reset.sh` — restaura o serviço de exemplo e limpa PRs temporários de hotfix no GitHub.
- `./scripts/chaos.sh` — injeta saturação de pool e gera carga sintética via CLI.
- `./scripts/record-replay.sh` — grava um novo snapshot sanitizado para o Modo Replay.
- `./scripts/load-test-lgtm.sh` — executa teste de carga e audita consumo de RAM dos contêineres.

:::warning Atenção ao rodar scripts no host com `.env`
O arquivo `.env.prod.template` define `TARGET_APP_URL=http://target-app-demo:3001` (hostname interno da rede Docker). Ao rodar os scripts diretamente na sua máquina host, sobrescreva a URL **inline no comando**:

```bash
TARGET_APP_URL=http://127.0.0.1:3001 ./scripts/reset.sh
```

**Não** coloque `export TARGET_APP_URL=http://127.0.0.1:3001` no `~/.zshrc` ou `~/.bashrc`, pois o Docker Compose prioriza variáveis do shell sobre o `.env` e quebraria a comunicação entre os contêineres.
:::

## Solução de problemas comuns

| Sintoma                                        | Causa provável                                                                                                                                                                                                                                                               | Como resolver                                                                                                                                                                                                                             |
| :--------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SSE Offline** no cabeçalho do War Room       | Orquestrador ainda inicializando ou fora do ar.                                                                                                                                                                                                                              | Verifique `docker compose ps` e `docker compose logs orchestrator`.                                                                                                                                                                       |
| **Orquestrador reiniciando em loop**           | Log `FATAL: GRAFANA_WEBHOOK_TOKEN, DASHBOARD_API_TOKEN and MCP_AUTH_TOKEN must be distinct`: dois tokens com o mesmo valor.                                                                                                                                                  | Gere um valor próprio para cada token (`openssl rand -hex 24`) no `.env` e recrie o serviço.                                                                                                                                              |
| **HTTP 403** ao acionar Modo Live              | Chave `LIVE_DEMO_KEY` ausente/inválida ou desafio Turnstile expirado. Com `REQUIRE_DEMO_KEY=true` e nenhuma `LIVE_DEMO_KEY` no servidor, o Modo Live só fica liberado com `NODE_ENV` igual a `development` ou `test`; com `REQUIRE_DEMO_KEY=false`, ele é público sem chave. | Informe a chave no painel **Demonstração** ou complete o Turnstile novamente. Se o servidor não tiver `LIVE_DEMO_KEY`, defina-a no `.env` e recrie o orquestrador antes de informá-la.                                                    |
| **HTTP 429** ao simular incidente              | Janela de cooldown (2 min) ou rate limit ativo.                                                                                                                                                                                                                              | Aguarde os segundos informados no aviso antes de tentar novamente.                                                                                                                                                                        |
| **Fluxo parado em `0. Coleta LGTM`**           | Alerta suprimido (`REPEAT_SUPPRESSION_SECONDS` / `REJECTION_COOLDOWN_SECONDS`) ou Grafana em `GRAFANA_ALERT_REPEAT_INTERVAL` (ex.: `15m`) porque o alvo continuou degradado.                                                                                                 | Ajuste a supressão e **Restaurar alvo ao aprovar** em **Configurações (⚙️)**, clique em **Restaurar Serviço** e aguarde ~30s antes de novo disparo, ou reduza `GRAFANA_ALERT_REPEAT_INTERVAL` no `.env` e execute `docker compose up -d`. |
| **Configurações em modo somente leitura**      | `SETTINGS_ADMIN_TOKEN` não configurado em ambiente demo.                                                                                                                                                                                                                     | Defina `SETTINGS_ADMIN_TOKEN` no `.env`, recrie o serviço (`docker compose up -d --force-recreate orchestrator`) e informe o token no painel **Configurações**.                                                                           |
| **Serviço alvo como `Inacessível`**            | Alvo offline ou sem métricas recentes no Prometheus.                                                                                                                                                                                                                         | Confirme que o serviço está saudável (`GET /health`) e enviando telemetria OTLP ao Collector.                                                                                                                                             |
| **Link de decisão expirado ou `409 Conflict`** | TTL do link excedido ou incidente já aprovado/rejeitado.                                                                                                                                                                                                                     | Cada incidente aceita uma única decisão dentro do prazo configurado (padrão 15 min).                                                                                                                                                      |
| **Toast "Falha na conexão com o modelo LLM"**  | Chave de API ausente/inválida, modelo incompatível com `LLM_PROVIDER`, cota excedida ou `LLM_BASE_URL` inacessível.                                                                                                                                                          | Confira `LLM_MODEL`/`LLM_FALLBACK_MODEL` em **Configurações (⚙️ → IA)** e `LLM_PROVIDER`, `LLM_API_KEY` e `LLM_BASE_URL` no `.env`. Quando possível, o diagnóstico segue via fallback determinístico.                                     |
