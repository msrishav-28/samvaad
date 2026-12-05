# Samvaad

![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![Next.js 16.5](https://img.shields.io/badge/Next.js-16.5-000000?logo=nextdotjs&logoColor=white)
![React 19.3.1](https://img.shields.io/badge/React-19.3.1-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3FCF8E?logo=supabase&logoColor=white)

Samvaad is an English voice-practice application for students preparing for interviews, vivas, debates, group discussions, and presentations. Choose a curated or custom researched topic, optional resume/viva PDF context, difficulty, and duration (`120..900` seconds in whole minutes, including `3`- and `5`-minute presets); speak with disclosed AI participants; then review feedback grounded in the saved transcript.

Developed for **Gnani AI's The Great Indian AI Internship Challenge**.

## Practice and feedback

| Practice mode    | Conversation                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| Interview        | 1-on-1 `interviewer` supporting Job track (role + Resume PDF) or General track (purpose + topic).     |
| Viva             | 1-on-1 `examiner` asking why, how, and what-if questions grounded in topic and uploaded study PDF.    |
| Debate           | 1-on-1 `opponent` using synthesized topic briefs and returning argument-polish rewrites.              |
| Group discussion | Three distinct AI peers (`peer_a`, `peer_b`, `peer_c`) + light `moderator` + silent reviewer.         |
| Presentation     | Protected uninterrupted `2/3` delivery phase followed by `phase: "qa"` audience Q&A and silent notes. |

The backend provides five curated topics plus user-created custom researched topics, Resume (`resume`) and Viva study (`viva_material`) PDF ingestion via `unpdf`, Gentle/Standard/Intense difficulty, non-blocking Render gateway warmup + real-time SSE progress streams, and mode-specific `v2` scoring rubrics alongside legacy `v1` rubrics under a single canonical `/api/*` API surface. Each scorecard excludes unreached `notApplicable` dimensions from the overall total, computes percentage scores server-side, and verifies student evidence quotes against the finalized transcript.

Live availability depends on configuration and service readiness. This repository is not evidence of production acceptance. Voice sessions cannot resume after disconnection, and complete final-word capture still needs real-device acceptance. See [validation and limitations](documentation/validation.md).

Samvaad streams audio in memory and has no raw-audio recording or playback feature. It stores transcripts and feedback. Coaching evaluates text evidence; it does not measure pronunciation, emotion, or vocal confidence. External provider retention depends on the operator's accounts and agreements.

## Start locally

Use Node.js 24 and npm with the committed lockfile.

```sh
npm ci
```

Copy [.env.example](.env.example) to the ignored `.env.local` file without overwriting an existing configuration. Add the required service settings using the [configuration reference](documentation/configuration.md). The sample keeps paid voice sessions disabled.

```sh
npm run dev
```

Open [the local application](http://127.0.0.1:3013). For configured voice testing, run the separate gateway in another terminal:

```sh
npm run gateway:build
npm run gateway:start
```

Without service configuration, the public pages can be inspected, but protected practice operations remain unavailable. Follow [development setup](documentation/development.md) for database prerequisites, preview screens, and first-session checks.

## Architecture

```mermaid
flowchart LR
  Student[Student browser] -->|Account and practice requests| Web[Next.js web application]
  Web -->|Identity and owned records| Data[Supabase Auth and PostgreSQL]
  Web -->|Short-lived voice grant| Student
  Student <-->|Audio over WebSocket| Gateway[Persistent Node.js voice gateway]
  Gateway -->|Grant and final transcript evidence| Data
  Gateway <-->|Speech recognition and synthesis| Gnani[Gnani Speech]
  Gateway -->|Conversation context| Reasoning[Configured text reasoning service]
  Web -->|Finalized transcript for scoring| Reasoning
```

Gnani handles speech. Groq, Gemini, or an explicitly configured compatible text service supplies dialogue and scoring. There is no automatic provider fallback. Vercel and Render deployment files describe the web application and persistent gateway separately; their presence does not establish a working deployment.

## Documentation

- [One-page solution pitch](documentation/solution-pitch.md) and [PDF](output/pdf/samvaad-solution-pitch.pdf): the implemented product, vision, and next steps.
- [Student guide](documentation/user-guide.md): accounts, practice, feedback, and troubleshooting.
- [Documentation index](documentation/index.md): the complete user and engineering reading paths.
- [Development](documentation/development.md) and [configuration](documentation/configuration.md): local setup and environment settings.
- [Architecture](documentation/architecture.md), [API](documentation/api.md), [Frontend Contract](documentation/frontend-contract.md), and [database](documentation/database.md): implementation contracts and trust boundaries.
- [Operations](documentation/operations.md) and [validation](documentation/validation.md): deployment, recovery, diagnostics, and release checks.
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md): change discipline and sensitive-data handling.

## Repository checks

```sh
npm run check
npm run gateway:build
npm run build
```

`check` runs formatting checks, local documentation links, lint, strict type checking, and automated tests. Tests use synthetic content and embedded PostgreSQL. They do not certify microphones, provider accounts, hosting reliability, or student outcomes.

## Source layout

| Location              | Responsibility                                                       |
| --------------------- | -------------------------------------------------------------------- |
| `src/app`             | Website pages, HTTP routes, layout, and styles                       |
| `src/components`      | Marketing, account, practice, report, and reusable UI                |
| `src/lib/domain`      | Practice policies, transcript rules, and score validation            |
| `src/lib/client`      | Browser HTTP requests, resources, and audio transport                |
| `src/lib/server`      | Identity, owned sessions, processing, and scoring                    |
| `src/lib/voice`       | Voice protocol, provider transport, dialogue, and gateway connection |
| `gateway`             | Standalone persistent voice server                                   |
| `public`              | Microphone worklet, self-hosted fonts, and site icon                 |
| `supabase/migrations` | Ordered database definitions and operations                          |
| `scripts`, `tests`    | Configuration checks, opt-in probes, and automated verification      |

## Licensing

No repository-wide license file is included. Obtain the owner's permission before reuse or redistribution. Bundled font licenses are included alongside the [font files](public/fonts/).
