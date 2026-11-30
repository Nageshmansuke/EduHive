# EduHive

Full-stack collaborative learning platform with role-based access (Student, Teacher, Admin), courses, live WebRTC classrooms, real-time whiteboards, polls, study notes, leaderboards, and AI tutoring.

## Tech Stack

- **Backend**: Node.js, Express.js, MongoDB (Mongoose), Socket.IO
- **Frontend**: React 19, CRACO, Tailwind CSS
- **Deployment**: Vercel (frontend), Render (backend), MongoDB Atlas

## Project Structure

- `backend/` — Express API server, Socket.IO handlers, Mongoose models, and services
- `frontend/` — React SPA, Tailwind CSS, and CRACO build configuration
- `vercel.json` — Vercel build and SPA rewrite configuration

## Local Setup

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env
# Fill in MONGO_URL, JWT_SECRET, GEMINI_API_KEY, etc. in backend/.env
npm run dev
```

### 2. Frontend

```bash
cd frontend
npm install --legacy-peer-deps
npm start
```

## Build

```bash
cd frontend
npm run build
```
