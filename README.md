# EduHive

**Online group study for students who live far apart.** Friends create a group, share one invite link, and study together with video calls, chat, a shared whiteboard and group notes. Teachers add courses and live classes, and an AI tutor helps when everyone is stuck.

**Live site:** [eduhive-figg.vercel.app](https://eduhive-figg.vercel.app). It runs on free hosting, so the first visit can take a minute or two.

**Built with:** React 19, Tailwind CSS, Node.js, Express, Socket.IO, WebRTC, MongoDB, Google Gemini and optional Redis.

## Features

| Area | What it does |
|---|---|
| Group study | Private groups of up to 8 students: invite link, group call, chat, planned sessions, whiteboards and notes that everyone can edit |
| Courses | Teachers create courses and upload videos, PDFs and text lessons. Admins approve them. Students enroll and track progress. |
| Live classroom | Video calls for up to 8 people with screen sharing, mute controls and chat |
| Real-time tools | Chat, live polls and a shared whiteboard |
| Study notes | Share notes to view or edit. If two people edit at once, neither loses text. |
| AI tutor | Chat, PDF summaries and saved study sheets, powered by Gemini |
| Motivation | Points and leaderboards |
| Roles | Separate sign-in and registration for students, teachers and admins |
| Admin | Approves teachers, courses and lessons, manages users, and sees analytics |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React app]
    RTC[WebRTC]
  end
  UI -- REST --> API[Express API]
  UI -- WebSocket --> IO[Socket.IO]
  RTC <-- audio and video --> Peer[Other browsers]
  API --> Cache[(In-process cache)]
  Cache --> DB[(MongoDB)]
  IO --> DB
  API --> AI[Gemini]
  API --> Disk[(Uploaded files)]
  API -. optional .-> Redis[(Redis)]
  IO -. optional .-> Redis
```

Key design choices:

- **Fast repeat requests:** sessions, courses and leaderboards are cached, and the related entries are cleared when data changes.
- **Reliable chat:** each message is stored before it is sent out. Retries never create duplicates, and missed messages load after a reconnect.
- **Direct video:** audio and video go straight between browsers. The server only connects them.
- **No lost updates:** votes, points and enrollments change in one atomic step.
- **Controlled AI cost:** daily limits, saved results and a circuit breaker protect the Gemini calls.
- **Room to grow:** with Redis, several server instances share messages, call members and rate limits.

## Performance

Load test of the version before and after the upgrade, with the same data and machine:

| Virtual users | Average response | 95th percentile | Requests per second |
|---|---|---|---|
| 10 | 184 → 36 ms (80% lower) | 266 → 64 ms | 25 → 47 |
| 150 | 1,295 → 134 ms (90% lower) | 1,952 → 365 ms | 79 → 439 |

One server also delivered 30,000 of 30,000 chat messages to 1,000 connected sockets, 95% of them within 78 ms.

These are lab results from k6 on a 2-core machine, with a warm cache and a simulated 50 ms database delay. They are not measurements of a live site.

## Security

- Passwords are hashed with bcrypt. Login sessions can be revoked, and only a hash of each token is stored.
- Login cookies are `httpOnly`, and changes made with them need a CSRF token.
- Every request is checked for role and for access to that specific course, group, note or room.
- Nobody can give themselves power: an admin approves each teacher, and admin registration needs a secret code.
- Teachers can only reach their own subjects, courses and students. Study groups are invisible to anyone who is not a member.
- Input is validated with Zod, and uploads are checked by content as well as by name.
- Logins, API requests and socket events are rate limited, per visitor and per account.
- A Content Security Policy limits which scripts and servers the site can use.
- The public demo logins are refused when `NODE_ENV=production`.

## Run it locally

You need Node.js 20.19 or newer and a MongoDB database (local or Atlas).

**1. Backend**

```bash
cd backend
npm install
cp .env.example .env
npm run dev
```

Fill in `backend/.env` before the last command. The API runs on `http://localhost:8001`.

**2. Frontend**, in a second terminal

Create `frontend/.env` with this line:

```
REACT_APP_BACKEND_URL=http://localhost:8001
```

```bash
cd frontend
npm install --legacy-peer-deps
npm start
```

Open `http://localhost:3000`.

### Backend settings

| Variable | Required | Purpose |
|---|---|---|
| `MONGO_URL` | Yes | MongoDB connection string |
| `DB_NAME` | Yes | Database name |
| `JWT_SECRET` | Yes | Signs login tokens. At least 32 characters in production. |
| `CORS_ORIGINS` | Yes | Address of the frontend |
| `NODE_ENV` | In production | Set to `production` |
| `GEMINI_API_KEY` | For AI | Turns on the AI features |
| `ADMIN_SIGNUP_CODE` | To register admins | Secret code of at least 16 characters. Empty means admin registration is off. |
| `REDIS_URL` | For several instances | Shares live state between servers |
| `WEBRTC_TURN_URLS` | Recommended | Video relay for strict networks |

All other options are listed in `backend/.env.example`.

## Demo data

> **Warning:** this replaces everything in the configured database and the upload folder. Use a separate demo database, never a live one.

```bash
cd backend
npm run seed                          # preview only, changes nothing
npm run seed -- --confirm <DB_NAME>   # back up, clear, load and check
```

| Role | Email |
|---|---|
| Student | `liam.patel@eduhive.dev` |
| Teacher | `ava.chen@eduhive.dev` |
| Admin | `priya.admin@eduhive.dev` |

The password for all demo accounts is `Demo@12345`. Choose the matching role on the sign-in form. To show a button that fills in the demo account, add `REACT_APP_DEMO_LOGIN=true` to `frontend/.env` and restart the frontend. Leave this off on a live site.

## Tests

The 63 automated tests start real servers and cover permissions, study groups, chat, calls, uploads and AI limits. They need a local MongoDB. Redis is optional, and the multi-server tests are skipped without it.

```bash
docker run -d -p 127.0.0.1:27017:27017 mongo:7
docker run -d -p 127.0.0.1:6379:6379 redis:7

cd backend
TEST_REDIS_URL=redis://127.0.0.1:6379 npm test
```

In Windows PowerShell, run `$env:TEST_REDIS_URL="redis://127.0.0.1:6379"` first, then `npm test`.

## Deploy

1. **Backend:** use a Node host that stays on, such as Render, because live connections must remain open. Uploaded files need a persistent disk.
2. **Frontend:** import the repository in Vercel and set `REACT_APP_BACKEND_URL` to the backend address. `vercel.json` contains the build settings. If your backend address changes, update it in the `Content-Security-Policy` line there too, or the browser will block the connection.

To run several backend instances, set `REDIS_URL`, turn on sticky sessions and give them shared file storage.

## Project structure

```
backend/
  routes/       REST endpoints
  services/     Business logic: access, study groups, chat, rooms, AI
  sockets/      Real-time events
  models/       Database schemas
  middleware/   Login, rate limits, uploads, errors
  scripts/      Demo data
  tests/        Automated tests
frontend/src/
  pages/        Screens
  components/   Shared interface parts
  hooks/        Chat and video logic
  contexts/     Signed-in user and socket connection
```

## Known limits

- Calls are limited to 8 people, because every browser sends its video to every other one. Larger classes need a media server such as LiveKit.
- Without a TURN server, video can fail on some office and mobile networks.
- Uploads are stored on the server's disk, not yet in cloud storage.
