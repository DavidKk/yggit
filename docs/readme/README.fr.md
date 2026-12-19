<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — Espace de travail Git IA Open Source avec graphe Arbre-Monde" width="840" />

# Yggit

**Your Git history, brought to life.**

Visualisez votre historique Git, gérez vos worktrees, détectez les problèmes de dépôt et comprenez votre code avec l'IA. Un espace de travail Git open source, local-first, conçu pour l'ère du développement assisté par IA.

**Sans installation · Sans inscription · Open Source · Local-first**

<p>
  <a href="https://yggit.vercel.app"><strong>Essayer en ligne</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>Télécharger l'app</strong></a>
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

## Pourquoi Yggit ?

À l'ère du développement assisté par IA, le vrai défi n'est plus de saisir des commits isolés — mais d'**aligner les humains et les agents de code** :

- **Permettre aux humains de comprendre les Agents** — Voyez clairement _ce que_ les agents modifient sur vos branches et worktrees (attribution `Generated-By`), _comment_ et _pourquoi_ le code est arrivé là (traçage `A → B → C`, **Agent Spotlight**, **traces d'exécution**), et _quel est le résultat_ (diffs nets `merge-base`, **fiches de décision 30s**).
- **Aider les Agents à savoir quoi faire — en toute sécurité** — Guidez et encadrez **Yggi** et vos agents externes (`Claude`, `Codex`, `Cursor`, `Gemini`, `Antigravity` via MCP) grâce aux playbooks `SKILL.md`, aux outils isolés par scope, aux chemins protégés (`.yggit.json`), aux cartes de confirmation et aux **tâches proactives** poussées par Workdesk et Yggi.

Yggit réunit ces capacités en un **plan de contrôle Git ouvert et local-first**, dans votre navigateur, en serveur local ou en application de bureau native.

### Nos priorités de conception

- **Observabilité humaine & Traçabilité des événements** — Attribution IA/humain, traçage des lignées de fusion multi-branches, traces d'appels d'outils (`matchedSkills`, arguments, sorties, latence) et surbrillance **Agent Spotlight** sur le graphe.
- **Exécution guidée des Agents & Tâches proactives** — Encadrez les écritures avec des outils en lecture seule et des SOP `SKILL.md`, pendant que Workdesk et Yggi poussent proactivement les synchronisations, nettoyages et alertes de conflit.
- **Clarté et impact net avant la plomberie brute** — Le DAG organique Arbre-Monde combiné aux diffs nets `merge-base` révèle la portée réelle en quelques secondes.
- **Souveraineté locale et adoption progressive en équipe** — Fonctionne sans compte avec masquage des secrets côté client ; ajoutez un Team Server headless lorsque votre équipe a besoin du radar partagé, des règles SOP ou des catalogues d'espaces.

### Yggit est-il fait pour vous ?

| Idéal si vous…                                                                                                                                        | Ce que Yggit ne cherche pas à remplacer…                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Gérez plusieurs dépôts, branches, worktrees ou agents IA en parallèle et voulez comprendre clairement ce qui a changé, pourquoi et comment            | **L'hébergement GitHub / GitLab** — Yggit est un plan de contrôle local/équipe, pas un serveur distant d'hébergement Git   |
| Cherchez des guides `SKILL.md`, des garde-fous de scope, des tâches proactives et le masquage des secrets autour de vos propres modèles et CLI Agents | **Votre terminal ou IDE** — Continuez à coder et commiter où vous préférez ; Yggit complète votre flux sans vous enfermer  |
| Souhaitez des cartes de décision pré-fusion, un radar de conflits, l'attribution IA et des garde-fous SOP sans migrer vos dépôts hors de votre hôte   | **Un usage CLI minimal sur branche unique** — Pour un petit dépôt linéaire en `commit/push`, la CLI Git ou l'IDE suffisent |

---

## Fonctionnalités clés

### 1. Socle complet d'atelier Git

Un espace Git fiable avant même d'activer l'IA : remplacez les grilles rigides par un **DAG organique Arbre-Monde** (courbes de Bézier cubiques, séparateurs de dates sans espace, capsules Stash, anneau HEAD, nœuds de fusion), gérez vos **Worktrees** multi-dépôts, inspectez les **Code Diffs** mot à mot ou scindés, comparez via **Net Diff** `merge-base` et sécurisez vos actions par double confirmation.

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Socle Git Workbench — DAG Arbre-Monde, filtre Agent et Path Diff" width="840" /></p>

### 2. Collaboration Agent & Spotlight sur graphe

Comprenez _comment_ et _pourquoi_ un changement est arrivé sans fouiller des journaux sans fin : **Yggi** retrace les lignées de fusion (`feat/A → release/B → main`), isole uniquement les branches utiles (**Multi-Branch Solo**) et active **Agent Spotlight** pour illuminer commits clés et branches avec niveaux de preuve `Fact / Derived / Hypothesis`. Suivez l'attribution **`Generated-By` / `Agent-Task`** et les **Agent Context Traces** complets.

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Collaboration Agent — Spotlight sur lignée de fusion et isolation Solo" width="840" /></p>

### 3. Tâches proactives & Garde-fous guidés

Donnez aux agents des playbooks structurés et des limites claires : **Yggi** et **`Skill Watch`** détectent et poussent proactivement tâches (branches obsolètes, worktrees sales, dérives, conflits) avec **cartes de confirmation** (`propose_follow_up_actions`) avant toute écriture. Importez des `SKILL.md`, isolez les outils par scope et appliquez `.yggit.json` ainsi que les SOP d'équipe via **HTTP MCP**.

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="Tâches proactives — Cartes de confirmation et règles Skill" width="840" /></p>

### 4. Vue globale Workdesk

Gardez un poste de pilotage unique sur tous vos dépôts et worktrees parallèles : le tableau **Workdesk** organise les alertes en **Branch Maintenance**, **Merge & Integration**, **Engineering Standards** et **Code Review**, avec causes profondes, risques, plans d'action, **Boîte de réception** unifiée et **Team Server** optionnel (**Radar de conflits multi-machines**, **Fiches 30s**, PAT/2FA/Passkey, liens `yggit://open`).

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Vue globale Workdesk — Tableau multi-dépôts et plans d'action" width="840" /></p>

### Your code stays yours — Local-first & Confidentialité

**Local-first par conception** : vos dépôts, caches et jetons chiffrés restent sur votre appareil, avec masquage réversible côté client des secrets, e-mails et motifs sensibles avant tout envoi vers un fournisseur de modèles externe.

### Bring your own AI — Écosystème IA & MCP ouvert

Connectez vos propres modèles sans verrouillage fournisseur :

- **Browser AI** — Gemini Nano intégré à Chrome.
- **Browser Local AI** — Modèles open source hors ligne via WebGPU / WASM dans le navigateur.
- **Agents CLI locaux** — Adaptateurs pour Claude, Codex, Gemini, Cursor et Antigravity CLI.
- **APIs compatibles OpenAI & Cloud** — DeepSeek, OpenAI, Claude, Ollama et passerelles personnalisées avec listes blanches/noires par jokers.
- **Skills & HTTP MCP** — Importez des workflows `SKILL.md` (locaux ou GitHub) et connectez des serveurs Streamable HTTP MCP avec en-têtes personnalisés ou OAuth 2.0 (PKCE).

---

## Conçu pour le développement avec IA

Lorsque plusieurs agents IA modifient des branches et worktrees en parallèle, Yggit maintient humains et agents parfaitement alignés :

- **Traçabilité de chaque exécution Agent** — Suivez attribution, worktrees actifs, lignées de fusion et traces d'outils au même endroit.
- **Tâches proactives & Prévention des conflits** — Détectez tôt dérives, commits non poussés et risques de conflit à 3 voies.
- **SOP guidées & Confirmation sûre** — Encadrez les outils via `SKILL.md`, règles `.yggit.json` et validations explicites.
- **Interface en 10 langues** — Anglais, chinois simplifié/traditionnel, japonais, coréen, français, allemand, espagnol, portugais brésilien et russe.

---

## Modes d'exécution

Yggit propose trois modes (`YGGIT_SERVICE`) partageant la même expérience (avec fédération optionnelle vers **Team Server**) :

| Mode               | Fonctionnement                                               | Accès disque & Git                                                                                           |
| ------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **Local**          | Serveur Node.js près de vos dépôts                           | Git CLI natif complet, accès fichiers local, stockage chiffré et adaptateurs CLI locaux                      |
| **Desktop App**    | Shell natif Tauri v2 + sidecar Node 25 (`YGGIT_SERVICE=app`) | Git CLI natif complet, notifications/tray natifs, liens `yggit://` et mise à jour auto vérifiée              |
| **Edge / Browser** | Mode navigateur sans installation (`YGGIT_SERVICE=remote`)   | Aucun disque serveur — ouvre les dossiers locaux dans Chromium via File System Access API (`isomorphic-git`) |

---

## Confidentialité par conception

- **Aucun compte requis** : utilisez Yggit immédiatement, sans inscription ni télémétrie.
- **Stockage local-first** : index, caches et jetons chiffrés restent sur votre machine.
- **Frontières externes explicites** : les requêtes vers des LLM ou serveurs MCP tiers ne partent que vers les points de terminaison que vous configurez, avec masquage côté client en option. Voir `/settings/privacy` dans l'application.

---

## Démarrage rapide

Nécessite **Node.js ≥ 24.0.0** et **pnpm** (ainsi que **Rust** pour compiler l'application desktop Tauri v2).

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

Ouvrez [http://localhost:9009](http://localhost:9009) (ou l'URL LAN affichée au démarrage).

<details>
<summary>Commandes de développement, Team Server, tests et packaging Tauri</summary>

| Commande            | Usage                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Démarre le serveur de développement sur le port `9009` (écoute LAN par défaut)              |
| `pnpm dev:app`      | Lance Next.js HMR avec la fenêtre native Tauri v2                                           |
| `pnpm dev:lan`      | Serveur de développement LAN explicite                                                      |
| `pnpm dev:loopback` | Serveur local uniquement (`127.0.0.1`)                                                      |
| `pnpm start:team`   | Démarre le Team Server headless (PostgreSQL + pgvector)                                     |
| `pnpm build`        | Compile le bundle Next.js de production (`next build --webpack`)                            |
| `pnpm build:server` | Compile le Team Server autonome (`dist/team-server/yggit-team-server.mjs`)                  |
| `pnpm build:app`    | Compile le bundle App autonome, télécharge Node et prépare `.desktop-staging/app-root`      |
| `pnpm dist:mac`     | Empaquette `.app` macOS et `.zip` (`x64` / `arm64`)                                         |
| `pnpm dist:win`     | Empaquette l'installateur Windows NSIS (`.exe`)                                             |
| `pnpm dist:linux`   | Empaquette les paquets Linux `.deb`, `.rpm` et `.AppImage`                                  |
| `pnpm dist:dir`     | Génère le dossier Tauri non empaqueté pour test local                                       |
| `pnpm tauri:open`   | Lance le shell Tauri v2 connecté au serveur Next dev externe                                |
| `pnpm start`        | Démarre le serveur de production                                                            |
| `pnpm ok`           | Exécute `fix:imports`, Prettier, ESLint (`--max-warnings=0`), typecheck, Jest, build et E2E |
| `pnpm ok:ci`        | Vérification CI complète (`format:check`, `lint:check`, `typecheck`, `embedding:check`)     |

</details>

## Vérification des versions Desktop

Les builds publiés via [GitHub Actions](../../.github/workflows/build-app.yml) fournissent des preuves gratuites d'intégrité et de provenance :

- **GitHub Artifact Attestations (SLSA Build Provenance)** :
  ```bash
  gh attestation verify <chemin-installateur> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 & Signatures GPG (Linux / Windows)** : Vérifiez `SHA256SUMS` (et `SHA256SUMS.asc` / `*.asc` / `KEYS.asc` lorsqu'ils sont publiés) ; les mises à jour intégrées vérifient les signatures Ed25519 (Minisign) épinglées (`.sig` et `latest.json.sig`).
- **Notes de confiance système** :
  - **Windows** : La signature gratuite Open Source SignPath Foundation Authenticode est préconfigurée en CI ; les builds préliminaires non signés peuvent déclencher SmartScreen au double-clic.
  - **macOS** : Les releases utilisent actuellement une signature ad-hoc sans certificat payant Apple Developer ID ; Gatekeeper peut demander une confirmation au premier lancement (**Réglages Système -> Confidentialité et sécurité -> Ouvrir quand même**).

## Documentation

- [Index de la documentation](../README.md) — Spécifications d'architecture, PRDs, guides UX et standards de code.

## Contribuer

Les contributions sont les bienvenues ! Consultez [CONTRIBUTING.md](../../CONTRIBUTING.md) avant d'ouvrir une PR, et utilisez nos modèles sur [GitHub Issues](https://github.com/DavidKk/yggit/issues). Pour signaler une faille de sécurité, suivez [SECURITY.md](../../SECURITY.md).

## Licence

Yggit est un logiciel open source publié sous [licence MIT](../../LICENSE).
