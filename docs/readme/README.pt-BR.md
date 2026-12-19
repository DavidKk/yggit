<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — Workspace Git com IA Open Source e grafo Árvore do Mundo" width="840" />

# Yggit

**Your Git history, brought to life.**

Visualize o histórico do Git, gerencie worktrees, descubra problemas no repositório e entenda seu código com IA. Um workspace Git open source e local-first feito para a era do AI coding.

**Sem instalação · Sem cadastro · Open Source · Local-first**

<p>
  <a href="https://yggit.vercel.app"><strong>Testar online</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>Baixar App</strong></a>
</p>

<p>
  <a href="../../README.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a> · <a href="./README.fr.md">Français</a> · <a href="./README.de.md">Deutsch</a> · <a href="./README.es.md">Español</a> · <a href="./README.pt-BR.md">Português (Brasil)</a> · <a href="./README.ru.md">Русский</a>
</p>

<p>
  <a href="https://github.com/DavidKk/yggit/actions/workflows/ci.yml"><img src="https://github.com/DavidKk/yggit/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D24.0-brightgreen?style=flat-square&logo=node.js" alt="Node.js >= 24.0" /></a>
</p>

</div>

---

## Por que escolher o Yggit?

Na era do AI coding, o verdadeiro desafio não é mais digitar commits isolados, mas sim **manter humanos e agentes de código alinhados**:

- **Ajudar humanos a entender os Agentes** — Veja claramente _o que_ os agentes estão mudando em branches e worktrees (atribuição `Generated-By`), _como_ e _por que_ o código chegou ali (linhagem `A → B → C`, **Agent Spotlight**, **traces de execução**) e _como ficou o resultado_ (diffs líquidos `merge-base`, **Briefings de decisão 30s**).
- **Ajudar Agentes a saber o que fazer — com segurança** — Oriente e limite tanto o **Yggi** quanto agentes externos (`Claude`, `Codex`, `Cursor`, `Gemini`, `Antigravity` via MCP) usando playbooks `SKILL.md` editáveis, ferramentas isoladas por escopo, caminhos protegidos (`.yggit.json`), cartões de confirmação e **envio proativo de tarefas** do Workdesk e do Yggi.

O Yggit é um **plano de controle Git aberto e local-first** no navegador, servidor local e desktop nativo.

### No que focamos

- **Observabilidade humana e rastreabilidade de eventos** — Acompanhe alterações IA/humanas, rastreie merges entre múltiplos branches, inspecione traces de ferramentas (`matchedSkills`, argumentos, saídas, latência) e valide destaques **Agent Spotlight** no grafo.
- **Execução guiada e tarefas proativas** — Em vez de deixar agentes no chute, restrinja escritas atrás de ferramentas somente leitura e SOPs `SKILL.md`, enquanto Workdesk e Yggi enviam proativamente tarefas de sincronização, limpeza e conflitos.
- **Clareza e impacto líquido acima de comandos crus** — O DAG orgânico em Árvore do Mundo com diffs líquidos `merge-base` mostra o impacto real em segundos antes do merge.
- **Soberania local com adoção progressiva em equipe** — Roda sem cadastro e com mascaramento no cliente; adicione um Team Server headless quando a equipe precisar de radar compartilhado, SOPs e catálogos.

### O Yggit é para você?

| Combina muito se você…                                                                                                                       | Não tenta substituir…                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Coordena vários repositórios, branches, worktrees ou agentes de IA e quer entender claramente o que mudou, por quê e como os Agentes atuaram | **Hospedagem GitHub / GitLab** — O Yggit é um plano de controle local/equipe, não um servidor remoto de código                |
| Quer guias `SKILL.md`, limites de escopo, tarefas proativas e redação reversível de segredos envolvendo seus próprios modelos e CLI Agents   | **Seu terminal ou IDE** — Continue editando e commitando onde preferir; o Yggit complementa seu fluxo sem aprisionamento      |
| Precisa de cartões de decisão pré-merge, radar de conflitos, atribuição de IA e guardas SOP sem tirar seus repositórios do host Git atual    | **Fluxo CLI mínimo em branch único** — Para um repositório pequeno e linear usando só `commit/push`, Git CLI ou IDE já bastam |

---

## Principais recursos

### 1. Base sólida de workbench Git

Um workspace Git confiável antes mesmo de ligar qualquer IA: substitua grades rígidas por um **DAG orgânico em Árvore do Mundo** (curvas Bézier cúbicas, divisores de data sem espaços, cápsulas Stash, anel HEAD e junções de merge), gerencie **Worktrees** multirrepositório, revise **Code Diffs** por palavra ou divididos, compare via **Net Diff** `merge-base` e confirme ações destrutivas em duas etapas.

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Base de workbench Git — DAG em Árvore do Mundo, filtro Agent e Path Diff" width="840" /></p>

### 2. Colaboração com Agentes e Spotlight no grafo

Entenda _como_ e _por que_ uma mudança chegou sem garimpar logs intermináveis: o **Yggi** rastreia linhagens de merge (`feat/A → release/B → main`), permite isolar apenas esses branches (**Multi-Branch Solo**) e ativa o **Agent Spotlight** para iluminar commits e branches com evidências `Fact / Derived / Hypothesis`. Acompanhe atribuição **`Generated-By` / `Agent-Task`** e **traces Agent Context Trace** completos.

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Colaboração com Agentes — Spotlight de linhagem de merge e isolamento Solo" width="840" /></p>

### 3. Tarefas proativas e guardrails guiados

Dê aos agentes playbooks estruturados e limites claros: **Yggi** e **`Skill Watch`** detectam e sugerem tarefas proativamente (branches antigos, worktrees sujos, desvios, riscos de conflito) com **cartões de confirmação** (`propose_follow_up_actions`) antes de escrever. Importe `SKILL.md`, isole ferramentas por escopo e aplique `.yggit.json` e SOPs em grupo ao Yggi e a agentes externos via **HTTP MCP**.

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="Tarefas proativas — Cartões de confirmação e regras Skill" width="840" /></p>

### 4. Visão global Workdesk

Tenha um único cockpit sobre todos os repositórios ativos e worktrees paralelos: o painel **Workdesk** organiza alertas em **Branch Maintenance**, **Merge & Integration**, **Engineering Standards** e **Code Review**, exibindo causa raiz, riscos e plano de ação junto à **Caixa de entrada (Inbox)** unificada e à federação opcional com **Team Server** (**Radar de conflitos entre máquinas**, **Briefings 30s**, PAT/2FA/Passkey, `yggit://open`).

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Visão global Workdesk — Painel multirrepositório e planos de ação" width="840" /></p>

### Your code stays yours — Local-first e privacidade

**Local-first por padrão**: índices, caches e credenciais criptografadas ficam no seu dispositivo, com mascaramento reversível no cliente para tokens, e-mails e segredos personalizados antes do envio a provedores externos.

### Bring your own AI — Ecossistema aberto de IA e MCP

Conecte seus modelos preferidos sem aprisionamento:

- **Browser AI** — Gemini Nano integrado ao Chrome.
- **Browser Local AI** — Modelos open source offline via WebGPU / WASM no navegador.
- **Agentes CLI locais** — Adaptadores para Claude, Codex, Gemini, Cursor e Antigravity CLI.
- **APIs compatíveis com OpenAI e Cloud** — DeepSeek, OpenAI, Claude, Ollama e gateways próprios com filtros wildcard de allowlist/blocklist.
- **Skills e HTTP MCP** — Importe fluxos `SKILL.md` (locais ou GitHub) e conecte servidores Streamable HTTP MCP com cabeçalhos customizados ou MCP OAuth 2.0 (PKCE).

---

## Feito para AI Coding

Quando vários agentes de IA trabalham em paralelo em branches e worktrees diferentes, o estado do Git fica confuso rapidamente. O Yggit mantém tudo sob controle:

- **Rastreabilidade de cada execução Agent** — Acompanhe atribuição, worktrees ativos, linhagens de merge e traces de ferramentas em um só lugar.
- **Tarefas proativas e detecção de conflitos** — Identifique desvios, commits sem push e riscos de conflito 3-way antes da revisão.
- **SOPs guiadas e confirmação segura** — Limite ferramentas com `SKILL.md`, regras `.yggit.json` e confirmações explícitas.
- **Interface em 10 idiomas** — Inglês, chinês simplificado/tradicional, japonês, coreano, francês, alemão, espanhol, português brasileiro e russo.

---

## Modos de execução

O Yggit roda em três modos (`YGGIT_SERVICE`) mantendo a mesma experiência (com federação opcional ao **Team Server**):

| Modo               | Como funciona                                                 | Acesso a disco e Git                                                                                   |
| ------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Local**          | Servidor Node.js junto aos seus repositórios                  | Git CLI nativo completo, acesso local a arquivos, armazenamento criptografado e adaptadores CLI locais |
| **Desktop App**    | Shell nativo Tauri v2 + sidecar Node 25 (`YGGIT_SERVICE=app`) | Git CLI nativo completo, notificações/bandeja, `yggit://` e auto-updater verificado                    |
| **Edge / Browser** | Modo navegador sem instalação (`YGGIT_SERVICE=remote`)        | Sem disco no servidor — abre pastas locais no Chromium via File System Access API (`isomorphic-git`)   |

---

## Privacidade por design

- **Sem necessidade de conta**: Comece a usar imediatamente, sem cadastro ou telemetria.
- **Armazenamento local-first**: Índices, caches e tokens criptografados permanecem na sua máquina (ou no seu próprio Team Server se ativado).
- **Fronteiras externas explícitas**: As requisições só vão para os endpoints LLM ou MCP configurados por você, com redação opcional no cliente. Veja `/settings/privacy` no aplicativo.

---

## Primeiros passos

Requer **Node.js ≥ 24.0.0** e **pnpm** (e **Rust** ao compilar o app desktop Tauri v2).

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

Abra [http://localhost:9009](http://localhost:9009) (ou a URL LAN exibida ao iniciar).

<details>
<summary>Comandos de desenvolvimento, Team Server, testes e empacotamento Tauri</summary>

| Comando             | Finalidade                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Inicia o servidor de desenvolvimento na porta `9009` (escuta na LAN por padrão)                 |
| `pnpm dev:app`      | Inicia Next.js HMR junto com a janela nativa Tauri v2                                           |
| `pnpm dev:lan`      | Servidor de desenvolvimento LAN explícito                                                       |
| `pnpm dev:loopback` | Servidor apenas em loopback (`127.0.0.1`)                                                       |
| `pnpm start:team`   | Inicia o Team Server headless (PostgreSQL + pgvector)                                           |
| `pnpm build`        | Compila o bundle de produção Next.js (`next build --webpack`)                                   |
| `pnpm build:server` | Compila o Team Server independente (`dist/team-server/yggit-team-server.mjs`)                   |
| `pnpm build:app`    | Compila o bundle App standalone, baixa o Node sidecar e monta `.desktop-staging/app-root`       |
| `pnpm dist:mac`     | Empacota `.app` para macOS e `.zip` (`x64` / `arm64`)                                           |
| `pnpm dist:win`     | Empacota instalador Windows NSIS (`.exe`)                                                       |
| `pnpm dist:linux`   | Empacota pacotes `.deb`, `.rpm` e `.AppImage` para Linux                                        |
| `pnpm dist:dir`     | Empacota diretório Tauri descompactado para testes locais                                       |
| `pnpm tauri:open`   | Inicia o shell Tauri v2 conectado ao servidor Next dev externo                                  |
| `pnpm start`        | Inicia o servidor de produção                                                                   |
| `pnpm ok`           | Executa `fix:imports`, Prettier, ESLint (`--max-warnings=0`), typecheck, Jest, build e E2E      |
| `pnpm ok:ci`        | Verificação completa de CI (`format:check`, `lint:check`, `typecheck`, `embedding:check`, Jest) |

</details>

## Verificação de releases Desktop

As builds publicadas via [GitHub Actions](../../.github/workflows/build-app.yml) incluem comprovações gratuitas de integridade e procedência:

- **GitHub Artifact Attestations (SLSA Build Provenance)**:
  ```bash
  gh attestation verify <caminho-instalador> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 e assinaturas GPG (Linux / Windows)**: Confira `SHA256SUMS` (e `SHA256SUMS.asc` / `*.asc` / `KEYS.asc` quando publicados); as atualizações internas validam assinaturas Ed25519 (Minisign) fixadas (`.sig` e `latest.json.sig`).
- **Notas de confiança do SO**:
  - **Windows**: A assinatura gratuita OSS Authenticode via SignPath Foundation já está preparada no CI; builds prévias sem assinatura podem exibir aviso do SmartScreen ao abrir com duplo clique.
  - **macOS**: As versões atuais usam assinatura ad-hoc sem certificado pago Apple Developer ID, podendo solicitar confirmação do Gatekeeper na primeira abertura (**Ajustes do Sistema -> Privacidade e Segurança -> Abrir mesmo assim**).

## Documentação

- [Índice da documentação](../README.md) — Especificações de arquitetura, PRDs, guias UX e padrões de código.

## Contribuindo

Contribuições são bem-vindas! Leia [CONTRIBUTING.md](../../CONTRIBUTING.md) antes de abrir um Pull Request e use os templates em [GitHub Issues](https://github.com/DavidKk/yggit/issues). Para reportar falhas de segurança, siga [SECURITY.md](../../SECURITY.md).

## Licença

O Yggit é um software de código aberto licenciado sob a [Licença MIT](../../LICENSE).
