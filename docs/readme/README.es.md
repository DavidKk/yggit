<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — Espacio de trabajo Git con IA Open Source y grafo Árbol del Mundo" width="840" />

# Yggit

**Your Git history, brought to life.**

Visualiza el historial de Git, gestiona worktrees, detecta problemas en tus repositorios y comprende tu código con IA. Un espacio de trabajo Git open source y local-first pensado para la era del desarrollo con IA.

**Sin instalación · Sin registro · Open Source · Local-first**

<p>
  <a href="https://yggit.vercel.app"><strong>Probar online</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>Descargar App</strong></a>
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

## ¿Por qué Yggit?

En la era de la programación con IA, el reto ya no es teclear commits individuales, sino **mantener alineados a humanos y agentes de código**:

- **Ayuda a los humanos a entender a los Agentes** — Ve con claridad _qué_ cambian entre ramas y worktrees (atribución `Generated-By`), _cómo_ y _por qué_ llegó el código (`A → B → C`, **Agent Spotlight**, **trazas de ejecución**) y _qué tan bien quedó_ (diffs netos `merge-base`, **Resúmenes de decisión 30s**).
- **Ayuda a los Agentes a saber qué hacer — con límites claros** — Guía y restringe tanto a **Yggi** como a tus agentes externos (`Claude`, `Codex`, `Cursor`, `Gemini`, `Antigravity` vía MCP) con guías `SKILL.md` editables, herramientas por alcance, rutas protegidas (`.yggit.json`), tarjetas de confirmación y **envío proactivo de tareas** desde Workdesk y Yggi.

Yggit está diseñado como un **plano de control Git abierto y local-first** para navegador, servidor local y escritorio nativo.

### En qué nos enfocamos

- **Observabilidad humana y trazabilidad de eventos** — Sigue cambios IA/humanos, rastrea linajes de fusión multi-rama, inspecciona trazas de herramientas (`matchedSkills`, argumentos, salidas, latencia) y verifica **Agent Spotlight** en el grafo.
- **Ejecución guiada y tareas proactivas** — En lugar de dejar que los agentes adivinen, restringe escrituras tras herramientas de solo lectura y SOP `SKILL.md`, mientras Workdesk y Yggi empujan proactivamente tareas de sincronización, limpieza y conflictos.
- **Claridad e impacto neto antes que fontanería Git** — El DAG orgánico en Árbol del Mundo junto con diffs netos `merge-base` muestran el alcance real en segundos antes del merge.
- **Soberanía local con adopción progresiva en equipo** — Funciona sin registro y con anonimización en el cliente; añade un Team Server headless cuando el equipo necesite radar compartido, SOPs y catálogos.

### ¿Es Yggit para ti?

| Encaja muy bien si…                                                                                                                                   | No pretende reemplazar…                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Manejas varios repositorios, ramas, worktrees o agentes IA y quieres ver con claridad qué cambió, por qué y cómo trabajaron los Agentes               | **Alojamiento en GitHub / GitLab** — Yggit es un plano de control local/equipo, no un servidor remoto de repositorios |
| Quieres guías `SKILL.md`, límites de alcance, tareas proactivas y redacción reversible de secretos junto a tus propios modelos y Agentes CLI          | **Tu terminal o IDE** — Sigue editando y haciendo commits donde prefieras; Yggit complementa tu flujo sin ataduras    |
| Necesitas tarjetas de decisión pre-merge, radar de conflictos, atribución IA y reglas SOP sin migrar tus repositorios fuera de tu servidor Git actual | **Uso CLI mínimo en una sola rama** — Para un repo lineal pequeño con `commit/push`, Git CLI o tu editor ya bastan    |

---

## Características principales

### 1. Base sólida de taller Git

Un entorno Git confiable antes de activar cualquier IA: reemplaza cuadrículas rígidas por un **DAG orgánico en Árbol del Mundo** (curvas Bézier cúbicas, divisores de fecha sin huecos, cápsulas Stash, anillo HEAD y nodos de fusión), gestiona **Worktrees** multirrepositorio, revisa **Diffs** por palabra o divididos, compara ramas vía **Net Diff** `merge-base` y confirma acciones destructivas en dos pasos.

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Base Git Workbench — DAG en Árbol del Mundo, filtro Agent y Path Diff" width="840" /></p>

### 2. Colaboración con Agentes y Spotlight en el grafo

Comprende _cómo_ y _por qué_ llegó cada cambio sin excavar logs infinitos: **Yggi** rastrea rutas de fusión (`feat/A → release/B → main`), permite aislar solo esas ramas (**Multi-Branch Solo**) y activa **Agent Spotlight** para iluminar commits clave y ramas laterales con evidencia `Fact / Derived / Hypothesis`. Sigue la atribución **`Generated-By` / `Agent-Task`** y las **trazas Agent Context Trace** completas.

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Colaboración con Agentes — Linaje de fusión Spotlight y aislamiento Solo" width="840" /></p>

### 3. Tareas proactivas y barreras guiadas

Da a los agentes manuales claros y límites estrictos: **Yggi** y **`Skill Watch`** detectan y proponen proactivamente tareas (ramas obsoletas, worktrees sucios, desfases, riesgos de conflicto) mediante **tarjetas de confirmación** (`propose_follow_up_actions`) antes de escribir. Define flujos `SKILL.md`, aísla herramientas por scope y aplica `.yggit.json` y SOPs de grupo tanto para Yggi como para agentes externos por **HTTP MCP**.

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="Tareas proactivas — Tarjetas de confirmación y reglas Skill" width="840" /></p>

### 4. Vista global Workdesk

Controla todos tus repositorios y worktrees paralelos desde una sola cabina: el tablero **Workdesk** agrupa alertas en **Branch Maintenance**, **Merge & Integration**, **Engineering Standards** y **Code Review**, mostrando causa raíz, riesgos y plan de solución junto a la **Bandeja de entrada (Inbox)** unificada y la federación opcional con **Team Server** (**Radar de conflictos entre máquinas**, **Resúmenes 30s**, PAT/2FA/Passkey, `yggit://open`).

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Vista global Workdesk — Cabina multirrepositorio y planes de solución" width="840" /></p>

### Your code stays yours — Local-first y privacidad

**Local-first por diseño**: índices, cachés y credenciales cifradas permanecen en tu dispositivo, con redacción reversible en el cliente para tokens, correos y secretos personalizados antes de enviar prompts a proveedores externos.

### Bring your own AI — Ecosistema abierto de IA y MCP

Conecta tus modelos favoritos sin ataduras:

- **Browser AI** — Gemini Nano integrado en Chrome.
- **Browser Local AI** — Modelos open source offline con WebGPU / WASM en el navegador.
- **Agentes CLI locales** — Adaptadores para Claude, Codex, Gemini, Cursor y Antigravity CLI.
- **APIs compatibles con OpenAI y Cloud** — DeepSeek, OpenAI, Claude, Ollama y gateways propios con filtros wildcard de lista blanca/negra.
- **Skills y HTTP MCP** — Importa flujos `SKILL.md` (locales o GitHub) y conecta servidores Streamable HTTP MCP con cabeceras personalizadas o MCP OAuth 2.0 (PKCE).

---

## Diseñado para AI Coding

Cuando varios agentes de IA trabajan en paralelo sobre ramas y worktrees, Yggit mantiene alineados a humanos y agentes:

- **Trazabilidad de cada ejecución Agent** — Sigue atribución, worktrees activos, linajes de fusión y trazas de herramientas en un solo lugar.
- **Empuje proactivo y detección de conflictos** — Detecta desfases, cambios sin push y conflictos de fusión a 3 vías antes de la revisión.
- **SOPs guiadas y confirmación segura** — Restringe herramientas con `SKILL.md`, reglas `.yggit.json` y confirmaciones explícitas.
- **Interfaz en 10 idiomas** — Inglés, chino simplificado y tradicional, japonés, coreano, francés, alemán, español, portugués brasileño y ruso.

---

## Modos de ejecución

Yggit funciona en tres modos (`YGGIT_SERVICE`) compartiendo la misma experiencia (con federación opcional a **Team Server**):

| Modo               | Cómo funciona                                                 | Acceso a disco y Git                                                                                         |
| ------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Local**          | Servidor Node.js junto a tus repositorios                     | Git CLI nativo completo, acceso local a archivos, almacenamiento cifrado y adaptadores CLI locales           |
| **Desktop App**    | Shell nativo Tauri v2 + sidecar Node 25 (`YGGIT_SERVICE=app`) | Git CLI nativo completo, notificaciones/bandeja, `yggit://` y auto-actualizador verificado                   |
| **Edge / Browser** | Modo navegador sin instalación (`YGGIT_SERVICE=remote`)       | Sin disco en servidor — abre carpetas locales en Chromium mediante File System Access API (`isomorphic-git`) |

---

## Privacidad por diseño

- **Sin cuenta obligatoria**: Úsalo al instante sin registro ni telemetría.
- **Almacenamiento local-first**: Índices, cachés y tokens cifrados permanecen en tu equipo (o en tu Team Server propio si activas la sincronización).
- **Fronteras externas explícitas**: Las peticiones solo se envían a los endpoints LLM o MCP que tú configures, con redacción opcional en el cliente. Consulta `/settings/privacy` en la aplicación.

---

## Primeros pasos

Requiere **Node.js ≥ 24.0.0** y **pnpm** (además de **Rust** si compilas la app de escritorio Tauri v2).

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

Abre [http://localhost:9009](http://localhost:9009) (o la URL LAN mostrada al iniciar).

<details>
<summary>Comandos de desarrollo, Team Server, pruebas y empaquetado Tauri</summary>

| Comando             | Propósito                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| `pnpm dev`          | Inicia el servidor de desarrollo en el puerto `9009` (escucha en LAN por defecto)                |
| `pnpm dev:app`      | Inicia Next.js HMR junto con la ventana nativa Tauri v2                                          |
| `pnpm dev:lan`      | Servidor de desarrollo LAN explícito                                                             |
| `pnpm dev:loopback` | Servidor solo en loopback (`127.0.0.1`)                                                          |
| `pnpm start:team`   | Inicia el Team Server headless (PostgreSQL + pgvector)                                           |
| `pnpm build`        | Compila el bundle de producción de Next.js (`next build --webpack`)                              |
| `pnpm build:server` | Compila el Team Server independiente (`dist/team-server/yggit-team-server.mjs`)                  |
| `pnpm build:app`    | Compila el bundle App standalone, descarga Node sidecar y prepara `.desktop-staging/app-root`    |
| `pnpm dist:mac`     | Empaqueta `.app` para macOS y `.zip` (`x64` / `arm64`)                                           |
| `pnpm dist:win`     | Empaqueta el instalador NSIS para Windows (`.exe`)                                               |
| `pnpm dist:linux`   | Empaqueta paquetes `.deb`, `.rpm` y `.AppImage` para Linux                                       |
| `pnpm dist:dir`     | Empaqueta el directorio Tauri sin comprimir para pruebas locales                                 |
| `pnpm tauri:open`   | Inicia el shell Tauri v2 conectado al servidor Next dev externo                                  |
| `pnpm start`        | Inicia el servidor de producción                                                                 |
| `pnpm ok`           | Ejecuta `fix:imports`, Prettier, ESLint (`--max-warnings=0`), typecheck, Jest, build y E2E       |
| `pnpm ok:ci`        | Verificación completa de CI (`format:check`, `lint:check`, `typecheck`, `embedding:check`, Jest) |

</details>

## Verificación de lanzamientos de escritorio

Las compilaciones publicadas por [GitHub Actions](../../.github/workflows/build-app.yml) incluyen pruebas gratuitas de integridad y procedencia:

- **GitHub Artifact Attestations (SLSA Build Provenance)**:
  ```bash
  gh attestation verify <ruta-del-instalador> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 y firmas GPG (Linux / Windows)**: Verifica `SHA256SUMS` (y `SHA256SUMS.asc` / `*.asc` / `KEYS.asc` cuando estén presentes en el release); las actualizaciones internas verifican firmas Ed25519 (Minisign) fijadas (`.sig` y `latest.json.sig`).
- **Notas de confianza del SO**:
  - **Windows**: La firma gratuita Authenticode para OSS mediante SignPath Foundation ya está preparada en CI; las compilaciones previas sin firmar pueden mostrar SmartScreen al abrirlas con doble clic.
  - **macOS**: Actualmente las versiones llevan firma ad-hoc sin certificado de pago Apple Developer ID, por lo que Gatekeeper puede pedir confirmación en el primer inicio (**Ajustes del Sistema -> Privacidad y seguridad -> Abrir igualmente**).

## Documentación

- [Índice de documentación](../README.md) — Especificaciones de arquitectura, PRDs, guías UX y estándares de código.

## Contribuir

¡Las contribuciones son bienvenidas! Lee [CONTRIBUTING.md](../../CONTRIBUTING.md) antes de abrir un Pull Request y usa las plantillas de [GitHub Issues](https://github.com/DavidKk/yggit/issues). Para reportar vulnerabilidades de seguridad, sigue [SECURITY.md](../../SECURITY.md).

## Licencia

Yggit es software de código abierto publicado bajo la [Licencia MIT](../../LICENSE).
