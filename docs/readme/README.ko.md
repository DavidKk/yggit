<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — 세계수 Git 그래프 & AI 저장소 워크벤치" width="840" />

# Yggit

**Your Git history, brought to life.**

Git 히스토리를 시각화하고, Worktree를 관리하며, 저장소 문제를 사전에 발견하고 AI로 코드를 이해하세요. AI 코딩 시대를 위해 설계된 오픈소스 로컬 우선(Local-first) Git 워크스페이스입니다.

**설치 불필요 · 회원가입 불필요 · 오픈소스 · 로컬 우선**

<p>
  <a href="https://yggit.vercel.app"><strong>온라인 체험</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>앱 다운로드</strong></a>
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

## 왜 Yggit인가요?

AI 코딩 시대의 본질적인 과제는 커밋을 직접 입력하는 일이 아니라, **사람과 코딩 에이전트가 서로를 정확히 이해하고 조율하는 것**입니다:

- **사람이 Agent를 쉽게 이해하도록** — Agent가 여러 브랜치와 Worktree에서 **무엇을 처리 중인지**(`Generated-By` 기여도), **어떻게·왜 그 변경이 들어왔는지**(`A → B → C` 병합 경로 추적, **Agent Spotlight**, 실행 **이벤트 추적 Trace**), 그리고 **결과가 어떠한지**(`merge-base` 순수 Diff, **30초 의사결정 브리핑**)를 한눈에 확인합니다.
- **Agent가 무엇을 해야 하는지 안전하게 알도록** — 편집 가능한 `SKILL.md` 가이드, 스코프 제한 도구, 보호 경로 가드(`.yggit.json`), 확인 카드, 그리고 Workdesk·Yggi의 **능동적 작업 푸시**를 통해 내장 Yggi와 외부 Agent(Claude, Codex, Cursor, Gemini, Antigravity)를 올바른 절차 안에서 안내하고 제어합니다.

Yggit은 이를 브라우저·로컬 서버·네이티브 데스크톱 전반에 담아낸 **개방형 로컬 우선(Local-first) Git 컨트롤 플레인**입니다.

### 우리가 집중하는 핵심 가치

- **사람 중심 가시성과 이벤트 추적성** — AI/사람 커밋 기여도, 다중 브랜치 병합 계보 추적, 매칭된 Skill과 도구 입출력·지연 시간을 담은 실행 Trace, 근거 등급 기반 **Agent Spotlight** 하이라이트로 결과와 원인을 끝까지 추적합니다.
- **가이드 기반 Agent 실행과 능동적 작업 푸시** — Agent가 추측으로 움직이지 않도록 `SKILL.md` SOP와 읽기 우선·스코프 도구로 경계를 정하고, Workdesk와 Yggi가 동기화 드리프트·정리 대상 브랜치·충돌 위험을 먼저 띄워줍니다.
- **명령어 나열보다 전체 맥락과 순수 변경량** — 세계수 DAG와 `merge-base` 브랜치 순수 Diff로 병합 전 실제 영향 범위를 몇 초 만에 판단합니다.
- **로컬 데이터 주권과 점진적 팀 확장** — 가입 없이 클라이언트 측 민감정보 마스킹과 함께 즉시 실행되며, 팀 충돌 레이더나 그룹 SOP가 필요할 때만 헤드리스 Team Server를 추가할 수 있습니다.

### Yggit이 나에게 맞을까?

| 이런 분께 잘 맞습니다                                                                                                      | 이런 도구를 대체하려는 것은 아닙니다                                                                         |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 여러 저장소, 브랜치, Worktree, AI 코딩 에이전트를 병렬로 돌리며 무엇이 왜 어떻게 바뀌었는지 투명하게 추적하고 싶은 개발자  | **GitHub / GitLab 원격 호스팅** — Yggit은 원격 저장소 서버가 아니라 로컬/팀 컨트롤 플레인입니다              |
| `SKILL.md` 지침, 스코프 도구 경계, 능동 작업 푸시, 가역적 민감정보 마스킹을 얹어 BYO AI와 로컬 CLI Agent를 제어하려는 경우 | **터미널 또는 IDE 편집기** — 익숙한 도구로 코딩·커밋을 계속하면서 워크플로를 보완합니다                      |
| 기존 Git 호스트를 옮기지 않고도 병합 전 30초 의사결정 카드, 충돌 레이더, AI 커밋 귀속 추적, SOP 가드를 도입하려는 팀       | **단순 단일 브랜치 CLI 사용** — 작은 선형 저장소 하나에서 `commit/push`만 쓴다면 기본 CLI나 IDE Git으로 충분 |

---

## 핵심 기능

### 1. 탄탄한 Git 워크벤치 기본기

AI를 켜기 전부터 믿고 쓰는 작업대: 딱딱한 격자 그래프 대신 **유기적 세계수 DAG**(3차 베지어 곡선, 빈틈없는 날짜 구분선, Stash 캡슐, HEAD 링, 병합 노드)를 제공하고, 멀티 저장소 **Worktree**, 단어·분할 **Code Diff**, `merge-base` **순수 Diff**, 2단계 확인이 포함된 맞춤형 메뉴를 지원합니다.

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Git 워크벤치 기본기 — 세계수 DAG, Agent 커밋 필터 및 경로 Diff" width="840" /></p>

### 2. Agent 협업 작업 & 그래프 Spotlight

끝없는 로그를 뒤지지 않고도 이유와 맥락을 파악합니다: **Yggi**가 코드 병합 경로(`feat/A → release/B → main`)를 추적해 관련 브랜치만 남겨주는 **Multi-Branch Solo**와, Fact / Derived / Hypothesis 근거 등급과 함께 핵심 커밋 및 사이드바를 그래프에 바로 비춰주는 **Agent Spotlight**를 연결합니다. `Generated-By` / `Agent-Task` 기여도와 **Agent Context Trace 이벤트 추적**도 함께 제공합니다.

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Agent 협업 및 그래프 Spotlight — 병합 계보 추적과 Solo 브랜치 격리" width="840" /></p>

### 3. 능동적 Agent 작업 푸시 & 가드레일

단순 수동 질의응답을 넘어섭니다: **Yggi**와 **`Skill Watch`**가 방치된 브랜치, Dirty worktree, 동기화 드리프트, 충돌 위험을 먼저 감지해 작업을 푸시하며, 쓰기 실행 전에는 반드시 **확인 제안 카드(`propose_follow_up_actions`)**로 사람의 승인을 받습니다. `SKILL.md` SOP, 스코프 도구 격리, `.yggit.json` 보호 경로, **HTTP MCP**로 외부 Agent까지 동일한 규칙으로 안내합니다.

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="능동적 Agent 작업 푸시 — 확인 카드 및 Skill 규칙 가드레일" width="840" /></p>

### 4. Workdesk 전역 관제

활성 저장소와 병렬 Worktree 전체를 한 화면에서 내려다봅니다: **Workdesk** 보드가 이슈를 **Branch Maintenance / Merge & Integration / Engineering Standards / Code Review** 4열로 정리해 근본 원인·위험·해결 계획을 보여주며, 통합 **Inbox** 및 선택형 헤드리스 **Team Server**(**크로스 머신 충돌 레이더**, **30초 의사결정 브리핑**, PAT/2FA/Passkey, `yggit://open`)와 연동됩니다.

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Workdesk 전역 관제 — 멀티 저장소 보드 및 상세 해결 계획" width="840" /></p>

### Your code stays yours — 로컬 우선 & 프라이버시 보호

**Local-first 아키텍처**: 저장소 인덱스, 캐시, 암호화된 API 인증 정보는 모두 사용자 기기에만 저장됩니다. 외부 모델로 전송되기 전에 민감한 토큰·이메일·사용자 지정 키워드를 가역적으로 마스킹하는 클라이언트 측 마스킹 기능도 내장되어 있습니다.

### Bring your own AI — 개방형 AI 모델 & MCP 생태계

특정 벤더에 종속되지 않고 원하는 AI 런타임을 연결할 수 있습니다:

- **Browser AI** — Chrome 내장 Gemini Nano.
- **Browser Local AI** — 브라우저에서 직접 실행되는 WebGPU / WASM 오프라인 오픈 모델.
- **로컬 CLI Agent** — Claude, Codex, Gemini, Cursor, Antigravity CLI 어댑터.
- **OpenAI 호환 & 클라우드 API** — DeepSeek, OpenAI, Claude, Ollama 및 커스텀 게이트웨이(와일드카드 허용/차단 필터 지원).
- **Skills & HTTP MCP** — `SKILL.md`(로컬/GitHub) 및 Streamable HTTP MCP 서버(커스텀 헤더 / MCP OAuth 2.0 PKCE 지원).

---

## AI 코딩 시대를 위한 설계

여러 AI 에이전트가 서로 다른 브랜치와 Worktree에서 동시에 작업해도 사람과 에이전트의 맥락이 어긋나지 않습니다:

- **모든 Agent 실행 추적 가능** — 기여도 트레일러, 병렬 Worktree, 병합 계보, 도구 실행 Trace를 한곳에 모았습니다.
- **능동 작업 푸시 & 충돌 조기 감지** — 원격 드리프트, 미푸시 변경, 3-way 병합 충돌 위험을 리뷰 전에 발견합니다.
- **SOP 가이드 & 안전 게이트** — `SKILL.md` 플레이북, `.yggit.json` 규칙, 명시적 확인 카드로 Agent를 안전하게 유도합니다.
- **10개 언어 완벽 지원** — 영어, 중국어(간체/번체), 일본어, 한국어, 프랑스어, 독일어, 스페인어, 포르투갈어(브라질), 러시아어를 지원합니다.

---

## 실행 모드

Yggit은 동일한 워크스페이스 경험을 3가지 실행 모드(`YGGIT_SERVICE`)로 제공합니다(선택적 **Team Server** 연동 포함):

| 모드               | 방식                                                              | 디스크 및 Git 접근                                                                         |
| ------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Local**          | 저장소 옆에서 실행되는 Node.js 서버                               | 전체 네이티브 Git CLI, 로컬 파일 접근, 암호화 로컬 저장소, 로컬 CLI 에이전트 연동          |
| **Desktop App**    | Tauri v2 네이티브 셸 + 내장 Node 25 Sidecar (`YGGIT_SERVICE=app`) | 전체 네이티브 Git CLI, 시스템 알림/트레이, `yggit://` 딥링크 및 검증된 자동 업데이트       |
| **Edge / Browser** | 브라우저 무설치 모드 (`YGGIT_SERVICE=remote`)                     | 서버 디스크 없음 — Chromium의 File System Access API와 `isomorphic-git`으로 로컬 폴더 열기 |

---

## 프라이버시 설계 원칙

- **계정 불필요**: 회원가입이나 텔레메트리 없이 즉시 사용할 수 있습니다.
- **로컬 우선 저장**: 저장소 데이터, 캐시, 암호화된 토큰은 사용자 기기에만 보관됩니다(동기화 활성화 시 자체 Team Server에 저장).
- **명확한 외부 경계**: 사용자가 직접 설정한 외부 LLM / MCP 엔드포인트로만 요청이 전송되며, 클라이언트 측 마스킹을 선택적으로 적용할 수 있습니다. 자세한 내용은 앱 내 `/settings/privacy`를 참고하세요.

---

## 시작하기

**Node.js ≥ 24.0.0** 및 **pnpm**이 필요합니다(Tauri v2 데스크톱 셸 빌드 시 **Rust** 툴체인 필요).

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

브라우저에서 [http://localhost:9009](http://localhost:9009)(또는 시작 로그의 LAN URL)을 열어 바로 사용할 수 있습니다.

<details>
<summary>개발, Team Server, 테스트 및 Tauri 데스크톱 앱 빌드 명령어 보기</summary>

| 명령어              | 용도                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | `9009` 포트에서 개발 서버 시작 (기본 LAN 수신)                                                     |
| `pnpm dev:app`      | Next.js HMR과 Tauri v2 네이티브 데스크톱 창을 함께 실행                                            |
| `pnpm dev:lan`      | 명시적 LAN 개발 서버 실행                                                                          |
| `pnpm dev:loopback` | 루프백(`127.0.0.1`) 전용 개발 서버 실행                                                            |
| `pnpm start:team`   | 헤드리스 Team Server 실행 (PostgreSQL + pgvector)                                                  |
| `pnpm build`        | 프로덕션 Next.js 번들 빌드 (`next build --webpack`)                                                |
| `pnpm build:server` | 독립 실행형 Team Server 번들 빌드 (`dist/team-server/yggit-team-server.mjs`)                       |
| `pnpm build:app`    | 독립 실행형 App 번들, Node Sidecar 및 `.desktop-staging/app-root` 구성                             |
| `pnpm dist:mac`     | Tauri macOS `.app` 및 `.zip` (`x64` / `arm64`) 패키징                                              |
| `pnpm dist:win`     | Windows NSIS 설치 파일 (`.exe`) 패키징                                                             |
| `pnpm dist:linux`   | Linux `.deb`, `.rpm`, `.AppImage` 패키지 생성                                                      |
| `pnpm dist:dir`     | 로컬 테스트용 비압축 Tauri 앱 디렉터리 패키징                                                      |
| `pnpm tauri:open`   | 외부 Next 개발 서버에 연결하여 Tauri v2 셸 실행                                                    |
| `pnpm start`        | 프로덕션 서버 시작                                                                                 |
| `pnpm ok`           | `fix:imports`, Prettier, ESLint(`--max-warnings=0`), 타입 체크, Jest, 프로덕션 빌드, E2E 일괄 실행 |
| `pnpm ok:ci`        | CI 검증 파이프라인 (`format:check`, `lint:check`, `typecheck`, `embedding:check`, Jest, 빌드)      |

</details>

## 데스크톱 릴리스 무결성 검증

[GitHub Actions](../../.github/workflows/build-app.yml)를 통해 배포되는 빌드에는 무료 무결성 및 출처 증명 파일이 함께 제공됩니다:

- **GitHub Artifact Attestations (무료 크로스 플랫폼 SLSA 출처 증명)**:
  ```bash
  gh attestation verify <설치파일-경로> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 및 GPG 서명(Linux / Windows)**: 릴리스의 `SHA256SUMS`(및 게시 시 `SHA256SUMS.asc` / `*.asc` / `KEYS.asc`)를 검증할 수 있으며, 앱 내 자동 업데이트는 내장 Ed25519(Minisign) 서명(`.sig`, `latest.json.sig`)을 검증합니다.
- **OS 신뢰 안내**:
  - **Windows**: 오픈소스 무료 SignPath Foundation Authenticode 서명 연동이 CI에 사전 구성되어 있으며, 미서명 프리뷰 빌드는 더블 클릭 시 SmartScreen 경고가 뜰 수 있습니다.
  - **macOS**: 현재 유료 Apple Developer ID 인증서 없이 ad-hoc 서명으로 배포되므로 첫 실행 시 Gatekeeper 확인이 필요할 수 있습니다(**시스템 설정 -> 개인정보 보호 및 보안 -> 확인 없이 열기**).

## 문서

- [문서 색인](../README.md) — 아키텍처 명세, PRD, UX 가이드 및 코딩 표준.

## 기여하기

기여를 환영합니다! PR을 열기 전에 [CONTRIBUTING.md](../../CONTRIBUTING.md)를 읽어주시고, 버그 제보나 기능 요청은 [GitHub Issues](https://github.com/DavidKk/yggit/issues)를 이용해 주세요. 보안 취약점은 [SECURITY.md](../../SECURITY.md)에 따라 비공개로 제보해 주세요.

## 라이선스

Yggit은 [MIT 라이선스](../../LICENSE)에 따라 배포되는 오픈소스 소프트웨어입니다.
