# NexNote

A responsive notes-and-tasks workspace built with Next.js, TypeScript, CSS, Firebase, and a server-side Gemini integration.

The app opens on a dedicated sign-in page inside an automatically animated 3D notebook. Signing in, creating an account, or choosing guest access opens Overview at `/workspace`. Desktop shows navigation, a searchable note list, and the editor together. Smaller screens show the list and editor separately. Gemini opens on demand, and the default light theme includes editable accent colors and a dark mode.

Overview shares the sign-in palette and includes a 3D notebook that opens and closes automatically, recent active notes, quick task entry and completion, and a seven-day schedule of calendar events and task deadlines.

## What works today

- Create, edit, pin, favorite, categorize, archive, and move notes to Trash; restore notes or permanently delete them from Trash.
- Create, rename, delete, and nest notebooks; assign notes to notebooks and filter the note list by notebook.
- Search note titles, content, categories, tags, and dates; filter notes by tag.
- Select multiple notes and move them to Trash; duplicate notes.
- Add, complete, and delete tasks, with due dates and priority levels.
- Automatically save note drafts after a short pause, with a visible save state.
- Switch between dark and light modes, personalize colors, choose a built-in background or upload an image, and adjust brightness, blur, panel opacity, and border opacity; appearance preferences are stored in the current browser.
- Edit note content directly with live rich-text formatting, including bold, italic, underline, headings, lists, checklists, block quotes, links, and images; insert editable tables in modern, striped, grid, or minimal styles. Existing Markdown notes remain supported. View word, character, and reading-time counts.
- Apply built-in templates, save personal templates, add tags and a cover-image URL to a note, and toggle full-screen editing.
- Import Markdown/TXT and export Markdown, TXT, HTML, or print-to-PDF; exports can include selected notes.
- Save in the current browser when Firebase is not configured.
- Sign up and sign in with Firebase Email/Password when configured.
- Store signed-in notes, tasks, and notebooks in the signed-in user's Firestore subcollections.
- Use the Gemini side panel for writing and planning help, including summaries, translations, outlines, checklists, comparisons, and clean, scrollable Markdown tables. It can also create or update notes, organize/archive them, and turn workspace content into task lists. AI cannot permanently delete notes or tasks.
- Keep Gemini conversation history in browser storage, separately keyed by signed-in account on this device.
- Send a bounded snapshot of the user's notes and tasks through one server-side Gemini endpoint. Authenticated requests apply per-minute, daily, and monthly user quotas and track provider token usage.
- View personal AI usage and limits. Verified administrators can view current-month per-user and total usage and configure daily/monthly limits.
- Responsive notes, overview, tasks, due-date calendar agenda, archive, and trash views.

## Current limitations

This project remains a browser-accessible application, not a fully finished production suite. Reminders, recurring tasks, custom tag administration, rich text drag-and-drop, and syntax highlighting are not implemented. Account support is Firebase Email/Password sign-in, registration, and password reset; profile/password management and local-to-cloud migration are not implemented. Custom templates can be saved and reused but not separately edited or deleted. Background preferences and AI conversation history are browser-local, and uploaded images are limited to 2 MB. PDF export uses the browser print dialog. These limitations are called out rather than represented as completed functionality.

Local mode is browser-local, not an account or cloud backup. It does not silently migrate data when signing in. Export or copy local notes before changing workspaces.

## Architecture

```text
Next.js App Router UI
  ├─ Firebase client SDK: Email/Password Auth + owner-scoped Firestore reads/writes
  ├─ Browser localStorage: explicit no-credentials, single-browser mode
  ├─ POST /api/ai
  │    ├─ Firebase Admin verifies the Firebase ID token
  │    ├─ Firestore transaction enforces per-user per-minute/day/month request quotas
  │    ├─ The shared Gemini API key stays in the server environment
  │    └─ Firestore usage records are writable only by the server
  ├─ GET /api/ai/usage: authenticated user's own counters and limits
  └─ GET/PATCH /api/admin/ai-usage: custom-claim administrator usage dashboard and limit management
```

### Firestore data model

| Path | Purpose | Access |
| --- | --- | --- |
| `users/{uid}/notes/{noteId}` | User-owned notes | Owner only, validated by `firestore.rules` |
| `users/{uid}/tasks/{taskId}` | User-owned tasks | Owner only, validated by `firestore.rules` |
| `users/{uid}/calendarEvents/{eventId}` | User-owned calendar events and recurrence/reminder settings | Owner only, validated by `firestore.rules` |
| `users/{uid}/notebooks/{notebookId}` | User-owned notebook names | Owner only, validated by `firestore.rules` |
| `users/{uid}/aiUsage/{period}` | Request and token counters | Server only |
| `users/{uid}/settings/ai` | Per-user AI limits | Server only |

Firebase Auth is the source of identity. The browser never supplies a trusted user ID to the AI endpoint: it sends a Firebase ID token, which the server verifies before selecting that user's usage records. Administrator routes additionally require the verified Firebase custom claim `admin: true`. Gemini receives only a bounded snapshot of the current user's notes and tasks. Content is treated as untrusted input, and the server validates every proposed operation and note ID before returning it to the client for persistence. No other user's notes, conversations, or uploaded files are queried.

## Tables, calendar, and AI proposals

- The workspace now keeps Notes, Tasks, Calendar, Archive, and Ask Gemini in the primary sidebar. Note search and creation stay in the top bar; tag filtering and import/export are grouped under **Tools** to reduce visual clutter. This follows the persistent navigation and contextual-action patterns seen in Notion Calendar without copying its branding or layout.
- Notes continue to store Markdown in the existing note document. Interactive note tables are editable Markdown tables, with built-in study, assignment, exam, task, meeting, budget, project, and comparison templates; row/column editing, sorting/filtering, CSV export, and basic `SUM`, `AVERAGE`, `MIN`, `MAX`, and `COUNT` range formulas are available from the editor's **Edit table** menu.
- Calendar events are stored per user in `users/{uid}/calendarEvents` (or `notely:local:calendarEvents` in local-only mode). The calendar supports month, week, day, and agenda views; event CRUD, duplication, categories, priorities, colors, note links, daily/weekly/monthly/yearly recurrence, and ICS import/export plus CSV export.
- Browser notifications are optional and require explicit permission. Reminders are evaluated while the app is open; this is not a background push-notification service.
- Calendar blocks inserted in notes are links to the shared calendar and associate newly created events with the open note.
- Gemini table and calendar requests return editable proposals. Tables can be inserted into an open note, copied/exported, or saved as a new note. Calendar proposals are editable and are saved only after explicit approval.
- No extra packages are required. Deploy the updated `firestore.rules` before using cloud calendar events. Local-only data stays in the current browser and does not synchronize across devices.

Current scope limitations: table formatting beyond the built-in visual styles, merged cells, XLSX/PDF table exports, custom recurrence rules, background notifications, drag-and-drop event movement, and conflict-aware timezone scheduling are not implemented. Calendar import accepts ICS; CSV import and uploaded-document extraction are not included. Reminders do not fire if the app is closed.

## Local development

1. Install Node.js 20.9 or newer.
2. Copy `.env.example` to `.env.local`.
3. Run `npm install` and `npm run dev`.
4. Open `http://localhost:3000`.

Without Firebase settings, select **Continue as guest** on the sign-in page. Notes and tasks persist in this browser's localStorage. Account sign-in and usage dashboards are unavailable. For local Gemini testing without Firebase, see the local-only path under **Gemini integration and usage administration**.

## Configure Firebase

1. Create a Firebase project and register a web app.
2. Enable **Authentication → Email/Password**.
3. Create a Firestore database.
4. Copy the web app configuration into the `NEXT_PUBLIC_FIREBASE_*` values in `.env.local`.
5. In Firebase Console, publish the repository's `firestore.rules`.
6. For AI, create a service account with the minimum Firestore access required and put its project ID, client email, and private key in the server-only `FIREBASE_ADMIN_*` values. In `.env.local`, encode private-key line breaks as `\n`.
7. Configure the shared `GEMINI_API_KEY` in server environment settings, and optionally set `GEMINI_MODEL`. Never prefix these with `NEXT_PUBLIC_` or expose them to the browser.
8. Configure `AI_DEFAULT_DAILY_LIMIT`, `AI_DEFAULT_MONTHLY_LIMIT`, and `AI_PER_MINUTE_LIMIT` for account defaults.
9. Deploy Firestore security rules and the collection-group index with `firebase deploy --only firestore`.
10. Assign administrator access to a trusted operator account with `node scripts/set-admin-claim.mjs <Firebase user ID or email>`. Run this only as a trusted Firebase project operator; the script preserves existing custom claims. The user must refresh their ID token or sign in again before the admin panel appears.
11. Restart the dev server after changing environment variables.

The `NEXT_PUBLIC_FIREBASE_*` web configuration is not an authorization boundary; the published Security Rules are. Never put a Firebase Admin private key or an AI provider key in a `NEXT_PUBLIC_` variable. Do not commit `.env.local`.

## Deployment

### Replit

Import the project folder as a ZIP from [Replit Import](https://replit.com/import). Include `.replit` and `package-lock.json` at the root. Replit uses Node.js 22, starts preview on port 3000, and builds and runs the production app with its Autoscale deployment settings.

Set Firebase and Gemini values using Replit Secrets. Add `NEXT_PUBLIC_FIREBASE_*` variables before building so Next.js can include the public Firebase configuration. Add the Replit preview and published hostnames to Firebase Authentication's authorized domains where applicable. Publish the Firestore rules and indexes in Firebase before enabling cloud sync and AI usage.

### Other Node.js hosts

1. Run `npm run build` and `npm run lint`.
2. Deploy the project to Vercel (or another Next.js host) and configure the required environment variables in the host's secret settings.
3. Configure the production hostname as an authorized Firebase Authentication domain.
4. Publish `firestore.rules` and `storage.rules` to the same Firebase project. Storage rules are prepared for future uploads; the current UI does not upload files.
5. Test sign-up, cross-user access denial, Firestore persistence, and configured AI quotas in the deployed environment before inviting users.


## Gemini integration and usage administration

The app uses one administrator-owned `GEMINI_API_KEY` on the server. Production AI requests use the authenticated `POST /api/ai` gateway; no BYOK flow exists. The key is sent to Google's Gemini REST API in a server-side header only. Gemini can return Markdown-formatted answers and a structured plan that creates or updates notes, organizes/archives them, or creates tasks. Summaries and tables can be shown in chat or saved into a note when requested. The server validates every action and referenced note against the supplied workspace before the client persists the changes. AI cannot permanently delete notes or tasks. Authenticated requests use a transactionally enforced per-minute, daily, and monthly user quota before calling the provider, then record Gemini's reported input/output token usage. Provider quota exhaustion and API failures return explicit errors; notes and tasks continue to work if AI is unavailable.

`GET /api/ai/usage` returns only the authenticated user's own counts. Verified admins can open **AI administration** in the app, which reads `GET /api/admin/ai-usage` and sets a user's custom limits with `PATCH /api/admin/ai-usage`. A blank custom daily or monthly limit inherits the configured application default. The dashboard aggregates usage recorded in the current calendar month; deploy the included Firestore collection-group index before use.

The Gemini key and Firebase Admin credentials are configured separately. For local experimentation without Firebase, when `NODE_ENV=development` and no `NEXT_PUBLIC_FIREBASE_PROJECT_ID` is set, the Gemini side panel can call the AI gateway without signing in or using a database. This local-only path accepts loopback-host requests and limits usage in server memory to 5 requests per minute and 20 per day; these temporary counters reset when the dev server restarts and are not an account-usage dashboard. It is disabled in production. The Gemini key must still be configured server-side, and a successful provider response is required before AI can be considered working. Without that key, the API explicitly returns `503`; no canned or success-shaped fallback is used.

## Build and lint

```bash
npm run lint
npm run build
```

## Delivery phases

1. **Workspace foundation (implemented):** responsive shell, note/task CRUD, local mode, optional Firebase Auth/Firestore, Firestore ownership rules, centralized Gemini gateway, per-user quotas, usage dashboard, and custom-claim admin usage controls. Live Gemini operation requires deployment configuration and testing.
2. **Content and organization:** rich-text editor, tags/folders, import/export, attachment upload and extraction/OCR.
3. **Productivity and AI:** calendar/reminders, chat history and selectable context, study tools, meeting and project workflows.
4. **SaaS operations:** subscription provider, collaboration and sharing, broader admin console, audit trail and deployment monitoring.

Remaining phases are not presented as working features yet. In particular, payment processing, shared links, team workspaces, document processing/analysis, persistent conversation history, notifications, and broad admin operations require implementation and security review before production use.
