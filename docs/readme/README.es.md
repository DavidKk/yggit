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

En la era de la programación con IA, el cuello de botella pasó de escribir commits manuales a **coordinar múltiples repositorios, ramas paralelas, worktrees aislados y agentes de código IA trabajando al mismo tiempo**. Los clientes Git tradicionales se quedan en cuadrículas rígidas y visores de diff aislados, ocultando desvíos y riesgos de fusión.

Yggit está diseñado como un **plano de control Git abierto y local-first** — uniendo **claridad orgánica en Árbol del Mundo**, **diagnósticos proactivos de Workdesk**, **un asistente IA abierto** y **gobernanza de equipo autoalojada opcional** en navegador, servidor local y escritorio nativo.

### En qué nos enfocamos

- **Claridad e impacto neto antes que fontanería Git** — El DAG orgánico en Árbol del Mundo junto con los diffs netos basados en `merge-base` muestran el alcance real de una rama en segundos.
- **Detección temprana antes que conflictos tardíos** — Workdesk, una bandeja de entrada unificada (Inbox) y un Radar de Conflictos opcional entre máquinas detectan desvíos, worktrees olvidados y ediciones superpuestas antes del merge.
- **Plano de control abierto para tu flujo actual** — Sigue usando tu terminal, IDE y agentes preferidos (Claude, Codex, Cursor, Gemini, Antigravity) unificando visibilidad mediante worktrees, MCP y atribución de commits.
- **Soberanía local con adopción progresiva en equipo** — Funciona sin registro y con anonimización de secretos en el cliente; añade un Team Server headless solo cuando tu equipo necesite radar compartido, guardas SOP o catálogos de workspaces.

### ¿Es Yggit para ti?

| Encaja muy bien si…                                                                                                                                   | No pretende reemplazar…                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Manejas varios repositorios, ramas, worktrees o agentes IA en paralelo y quieres una cabina única para vigilar estado, diffs netos e higiene          | **Alojamiento en GitHub / GitLab** — Yggit es un plano de control local/equipo, no un servidor remoto de repositorios |
| Buscas un entorno Git visual local-first (Browser Edge, Local Node o Desktop) con tus propios modelos IA y redacción reversible de secretos           | **Tu terminal o IDE** — Sigue editando y haciendo commits donde prefieras; Yggit complementa tu flujo sin ataduras    |
| Necesitas tarjetas de decisión pre-merge, radar de conflictos, atribución IA y reglas SOP sin migrar tus repositorios fuera de tu servidor Git actual | **Uso CLI mínimo en una sola rama** — Para un repo lineal pequeño con `commit/push`, Git CLI o tu editor ya bastan    |

---

## Características principales

### Git, brought to life — Visualización Árbol del Mundo

Reemplaza las cuadrículas industriales por un **DAG orgánico en Árbol del Mundo**: curvas Bézier cúbicas suaves, jerarquía visual entre tronco y ramas secundarias, divisores de fecha sin huecos y nodos semánticos (cápsulas Stash, anillo HEAD y nodos de fusión).

### Meet Yggi — Asistente IA de repositorios

Disponible como píldora flotante arrastrable, tarjeta de respuesta rápida o panel lateral redimensionable. Consulta estadísticas de ramas, diffs o fusiones, genera mensajes de commit, cita respuestas y revisa anotaciones **Agent Spotlight** con niveles de evidencia Fact / Derived / Hypothesis.

### Stay ahead of Git problems — Diagnósticos Workdesk

**Workdesk** analiza continuamente tus repositorios activos para detectar desfases de sincronización, commits sin push pendientes de revisión, ramas divergentes, worktrees paralelos y problemas de nomenclatura antes de que provoquen conflictos.

### One workspace, many repositories — Multirrepositorio y Worktrees

Cambia fácilmente entre repositorios locales y remotos y personaliza el menú contextual de ramas: acciones rápidas fijadas, submenús en cascada, doble confirmación para acciones destructivas y filtrado adaptativo.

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

### Colaboración en equipo y gobernanza SOP (Team Server opcional)

Conecta uno o varios **Team Servers** headless (`pnpm start:team` / `pnpm build:server`) manteniendo tus repositorios en local:

- **Radar de conflictos entre máquinas y tarjeta de decisión 30s** — Detecta archivos modificados compartidos entre worktrees de compañeros, revisa la preparación de ramas en 30 segundos y gestiona todo en la **Bandeja de entrada**.
- **Atribución de commits y gobernanza por grupos** — Trailers `Generated-By` / `Agent-Task`, reglas en `.yggit.json`, verificación y distribución de Skills/MCP por grupo, catálogos de workspaces y enlaces profundos `yggit://open`.
- **Autenticación empresarial y sincronización** — Cambio rápido entre múltiples Team Servers, sincronización cifrada de ajustes, tokens PAT, TOTP 2FA y Passkey (WebAuthn).

---

## Diseñado para AI Coding

Cuando varios agentes de IA trabajan en paralelo sobre distintas ramas y worktrees, el estado de Git se vuelve complejo rápidamente. Yggit te ayuda a mantener el control:

- **Visibilidad paralela de Worktrees y Agentes** — Supervisa worktrees activos, commits sin fusionar y divergencias en un único lugar.
- **Detección proactiva de sincronización y conflictos** — Detecta desfases y riesgos de conflicto de fusión a 3 vías con antelación.
- **Comprensión de Diffs e historial con IA** — Resume cambios y rastrea dónde se fusionó cada commit directamente en el grafo.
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
