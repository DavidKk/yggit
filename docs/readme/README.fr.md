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

À l'ère du codage assisté par IA, le goulot d'étranglement ne vient plus de la saisie manuelle des commits, mais de la **coordination de plusieurs dépôts, branches parallèles, worktrees isolés et agents IA travaillant simultanément**. Les clients Git classiques se limitent à des grilles rigides et des diffs isolés, laissant les dérives et risques de conflit dispersés.

Yggit est conçu comme un **plan de contrôle Git ouvert et local-first**, réunissant **la lisibilité organique d'un graphe Arbre-Monde**, **les diagnostics proactifs Workdesk**, **un assistant IA ouvert** et **une gouvernance d'équipe auto-hébergée en option** dans votre navigateur, en serveur local ou en application de bureau native.

### Nos priorités de conception

- **Clarté et impact net avant la plomberie brute** — Le DAG organique Arbre-Monde combiné aux diffs nets de branche (`merge-base`) vous permet de saisir en quelques secondes la portée réelle d'une branche.
- **Prévention précoce plutôt que correction tardive** — Les analyses continues Workdesk, la boîte de réception unifiée (Inbox) et le radar de conflits inter-machines détectent les dérives et éditions concurrentes avant la fusion.
- **Un plan de contrôle ouvert pour vos outils existants** — Conservez votre terminal, votre IDE et vos agents de code (Claude, Codex, Cursor, Gemini, Antigravity) tout en unifiant la visibilité via les worktrees, MCP et l'attribution des commits.
- **Souveraineté locale et adoption progressive en équipe** — Fonctionne sans compte avec masquage des secrets côté client ; ajoutez un Team Server headless uniquement lorsque votre équipe a besoin du radar partagé, des règles SOP ou des catalogues d'espaces.

### Yggit est-il fait pour vous ?

| Idéal si vous…                                                                                                                                      | Ce que Yggit ne cherche pas à remplacer…                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Gérez plusieurs dépôts, branches, worktrees ou agents IA en parallèle et voulez un poste de pilotage unique pour l'état et les diffs nets           | **L'hébergement GitHub / GitLab** — Yggit est un plan de contrôle local/équipe, pas un serveur distant d'hébergement Git   |
| Cherchez un atelier Git visuel local-first (Browser Edge, Local Node ou Desktop) avec vos propres modèles IA et masquage réversible des secrets     | **Votre terminal ou IDE** — Continuez à coder et commiter où vous préférez ; Yggit complète votre flux sans vous enfermer  |
| Souhaitez des cartes de décision pré-fusion, un radar de conflits, l'attribution IA et des garde-fous SOP sans migrer vos dépôts hors de votre hôte | **Un usage CLI minimal sur branche unique** — Pour un petit dépôt linéaire en `commit/push`, la CLI Git ou l'IDE suffisent |

---

## Fonctionnalités clés

### Git, brought to life — Graphe Git Arbre-Monde

Remplacez les grilles industrielles rigides par un **DAG organique en Arbre-Monde** : courbes de Bézier cubiques fluides, hiérarchie visuelle entre tronc et branches secondaires, séparateurs temporels sans espace perdu et marqueurs sémantiques (capsules Stash, anneau HEAD, nœuds de fusion).

### Meet Yggi — Assistant IA de dépôt

Disponible sous forme de pilule flottante déplaçable, carte de réponse rapide ou panneau latéral redimensionnable. Posez des questions sur vos branches, commits ou fusions, générez des messages de commit, citez des messages pour approfondir et explorez **Agent Spotlight** avec niveaux de preuve Fact / Derived / Hypothesis.

### Stay ahead of Git problems — Diagnostics Workdesk

**Workdesk** analyse en continu vos dépôts actifs pour détecter les dérives de synchronisation, les commits non poussés à relire, les branches divergentes, l'encombrement des worktrees parallèles et les anomalies de nommage avant qu'elles ne causent des conflits.

### One workspace, many repositories — Multi-dépôts & Worktrees

Basculez facilement entre dépôts locaux et distants et personnalisez votre menu contextuel de branche : actions rapides épinglées, sous-menus en cascade, double confirmation pour les actions destructives et filtrage adaptatif.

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

### Collaboration d'équipe & Gouvernance SOP (Team Server optionnel)

Connectez un ou plusieurs **Team Servers** headless (`pnpm start:team` / `pnpm build:server`) tout en gardant vos dépôts en local :

- **Radar de conflits multi-machines & Fiche de décision 30s** — Détectez les chevauchements non commités entre worktrees d'équipe, évaluez l'état de fusion en 30 secondes et traitez les tâches dans la **Boîte de réception**.
- **Attribution des commits & Gouvernance par groupe** — Trailers `Generated-By` / `Agent-Task`, règles `.yggit.json`, distribution de Skills/MCP et contrôles par groupe, catalogues d'espaces et liens profonds `yggit://open`.
- **Authentification & Synchronisation** — Basculement rapide entre plusieurs Team Servers, synchronisation chiffrée des paramètres personnels, jetons PAT, 2FA TOTP et Passkey (WebAuthn).

---

## Conçu pour le développement avec IA

Lorsque plusieurs agents IA modifient des branches et worktrees en parallèle, l'état Git devient vite complexe. Yggit vous aide à garder le contrôle :

- **Visibilité parallèle des Worktrees et Agents** — Suivez les worktrees actifs, les commits non fusionnés et les divergences au même endroit.
- **Détection proactive des synchronisations et conflits** — Repérez tôt les retards/avances et les risques de conflit de fusion à 3 voies.
- **Compréhension des Diffs par IA** — Résumez les changements et tracez l'origine des fusions directement sur le graphe.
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
