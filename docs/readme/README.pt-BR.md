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

Na era do AI coding, o gargalo deixou de ser digitar commits isolados e passou a ser **coordenar múltiplos repositórios, branches paralelos, worktrees isolados e vários agentes de IA alterando código ao mesmo tempo**. Clientes Git tradicionais param em grades rígidas e diffs pontuais, deixando desvios e riscos de conflito fragmentados.

O Yggit foi projetado como um **plano de controle Git aberto e local-first** — reunindo **clareza orgânica em Árvore do Mundo**, **diagnósticos proativos no Workdesk**, **um assistente de IA aberto** e **governança de equipe opcional auto-hospedada** no navegador, servidor local e desktop nativo.

### No que focamos

- **Clareza e impacto líquido acima de comandos crus** — O DAG orgânico em Árvore do Mundo combinado com diffs líquidos por `merge-base` revela em segundos o que realmente mudou em todo o branch.
- **Prevenção antecipada em vez de dor no merge** — Varreduras contínuas do Workdesk, Inbox unificada e Radar de Conflitos entre máquinas detectam divergências, worktrees esquecidos e edições sobrepostas antes da integração.
- **Plano de controle aberto para o seu fluxo atual** — Continue usando seu terminal, IDE e agentes favoritos (Claude, Codex, Cursor, Gemini, Antigravity), unificando a visibilidade via worktrees, ferramentas MCP e Commit Attribution.
- **Soberania local com adoção progressiva em equipe** — Roda sem cadastro e com mascaramento de segredos no cliente; conecte um Team Server headless apenas quando a equipe precisar de radar compartilhado, regras SOP ou catálogos de workspaces.

### O Yggit é para você?

| Combina muito se você…                                                                                                                                  | Não tenta substituir…                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Coordena vários repositórios, branches, worktrees ou agentes de IA em paralelo e quer um cockpit único para acompanhar estado, diffs líquidos e higiene | **Hospedagem GitHub / GitLab** — O Yggit é um plano de controle local/equipe, não um servidor remoto de código                |
| Quer um workbench Git visual local-first (Browser Edge, Local Node ou Desktop) com seus próprios modelos de IA e redação reversível de segredos         | **Seu terminal ou IDE** — Continue editando e commitando onde preferir; o Yggit complementa seu fluxo sem aprisionamento      |
| Precisa de cartões de decisão pré-merge, radar de conflitos, atribuição de IA e guardas SOP sem tirar seus repositórios do host Git atual               | **Fluxo CLI mínimo em branch único** — Para um repositório pequeno e linear usando só `commit/push`, Git CLI ou IDE já bastam |

---

## Principais recursos

### Git, brought to life — Visualização Árvore do Mundo

Substitua grades industriais por um **DAG orgânico em Árvore do Mundo**: curvas Bézier cúbicas suaves, hierarquia visual entre tronco e branches secundários, divisores de data sem espaços vazios e nós semânticos (cápsulas Stash, anel HEAD e junções de merge).

### Meet Yggi — Assistente de IA para repositórios

Disponível como pílula flutuante arrastável, cartão de resposta rápida ou painel lateral redimensionável. Pergunte sobre estatísticas de branches, diffs ou histórico de merges, gere mensagens de commit, cite respostas e inspecione destaques **Agent Spotlight** com níveis de evidência Fact / Derived / Hypothesis.

### Stay ahead of Git problems — Diagnósticos Workdesk

O **Workdesk** monitora continuamente seus repositórios ativos para detectar desvios de sincronização, commits sem push aguardando revisão, branches divergentes, excesso de worktrees paralelos e problemas de nomenclatura antes que virem conflitos.

### One workspace, many repositories — Multirrepositório e Worktrees

Alterne facilmente entre repositórios locais e remotos e personalize o menu de contexto de branches: ações rápidas fixadas, submenus em cascata, confirmação em duas etapas para ações destrutivas e filtragem adaptativa.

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

### Colaboração em equipe e governança SOP (Team Server opcional)

Conecte um ou mais **Team Servers** headless (`pnpm start:team` / `pnpm build:server`) mantendo seus repositórios locais:

- **Radar de conflitos entre máquinas e Cartão de decisão 30s** — Detecte arquivos alterados compartilhados entre worktrees de colegas, avalie a prontidão de branches e gerencie tudo na **Caixa de entrada**.
- **Atribuição de commits e governança por grupos** — Trailers `Generated-By` / `Agent-Task`, regras `.yggit.json`, distribuição de Skills/MCP e checagens por grupo, catálogos de workspaces e deep links `yggit://open`.
- **Autenticação e sincronização** — Troca rápida entre múltiplos Team Servers, sincronização criptografada de preferências, tokens PAT, 2FA TOTP e Passkey (WebAuthn).

---

## Feito para AI Coding

Quando vários agentes de IA trabalham em paralelo em branches e worktrees diferentes, o estado do Git fica confuso rapidamente. O Yggit mantém tudo sob controle:

- **Visibilidade paralela de Worktrees e Agentes** — Acompanhe worktrees ativos, commits não mesclados e divergências em um só lugar.
- **Detecção proativa de sincronização e conflitos** — Identifique desvios e riscos de conflito de merge 3-way com antecedência.
- **Compreensão de Diffs e histórico com IA** — Resuma mudanças e rastreie onde cada alteração foi mesclada diretamente no grafo.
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
