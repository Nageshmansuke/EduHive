import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ThemeProvider } from 'next-themes';
import { AuthProvider } from './contexts/AuthContext';
import { SocketProvider } from './contexts/SocketContext';
import ProtectedRoute from './components/ProtectedRoute';
import RoleGuard from './components/RoleGuard';
import { LoadingState } from './components/PageState';
import { Toaster } from './components/ui/sonner';
import Landing from './pages/Landing';
import './App.css';

// Each page is its own bundle, downloaded on first visit, so the landing page
// does not make every visitor fetch the charting and classroom code.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Courses = lazy(() => import('./pages/Courses'));
const CourseDetail = lazy(() => import('./pages/CourseDetail'));
const Leaderboard = lazy(() => import('./pages/Leaderboard'));
const Polls = lazy(() => import('./pages/Polls'));
const VideoClassroom = lazy(() => import('./pages/VideoClassroom'));
const AIAssistant = lazy(() => import('./pages/AIAssistant'));
const TeacherCourses = lazy(() => import('./pages/TeacherCourses'));
const AdminApprovals = lazy(() => import('./pages/AdminApprovals'));
const Whiteboard = lazy(() => import('./pages/Whiteboard'));
const StudyNotes = lazy(() => import('./pages/StudyNotes'));
const ProgressTracking = lazy(() => import('./pages/ProgressTracking'));
const AdminUsers = lazy(() => import('./pages/AdminUsers'));
const AdminAnalytics = lazy(() => import('./pages/AdminAnalytics'));
const SummaryPanel = lazy(() => import('./pages/SummaryPanel'));
const StudyGroups = lazy(() => import('./pages/StudyGroups'));
const StudyGroup = lazy(() => import('./pages/StudyGroup'));
const About = lazy(() => import('./pages/About'));
const Profile = lazy(() => import('./pages/Profile'));

// REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH

const page = (element, roles) => (
  <ProtectedRoute>
    {roles ? <RoleGuard allowedRoles={roles}>{element}</RoleGuard> : element}
  </ProtectedRoute>
);

function AppRouter() {
  return (
    <Suspense fallback={<LoadingState className="min-h-screen" />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/about" element={<About />} />
        <Route path="/dashboard" element={page(<Dashboard />)} />
        <Route path="/groups" element={page(<StudyGroups />)} />
        <Route path="/groups/:group_id" element={page(<StudyGroup />)} />
        <Route path="/courses" element={page(<Courses />, ['STUDENT', 'ADMIN'])} />
        <Route path="/courses/:course_id" element={page(<CourseDetail />)} />
        <Route path="/leaderboard" element={page(<Leaderboard />, ['STUDENT', 'ADMIN'])} />
        <Route path="/polls" element={page(<Polls />)} />
        <Route path="/video-classroom" element={page(<VideoClassroom />)} />
        <Route path="/ai-assistant" element={page(<AIAssistant />)} />
        <Route path="/teacher/courses" element={page(<TeacherCourses />, ['TEACHER', 'ADMIN'])} />
        <Route path="/admin/approvals" element={page(<AdminApprovals />, ['ADMIN'])} />
        <Route path="/whiteboard" element={page(<Whiteboard />)} />
        <Route path="/notes" element={page(<StudyNotes />)} />
        <Route path="/progress" element={page(<ProgressTracking />, ['STUDENT'])} />
        <Route path="/summary" element={page(<SummaryPanel />)} />
        <Route path="/profile" element={page(<Profile />)} />
        <Route path="/admin/users" element={page(<AdminUsers />, ['ADMIN'])} />
        <Route path="/admin/analytics" element={page(<AdminAnalytics />, ['ADMIN'])} />
        <Route path="*" element={<Landing />} />
      </Routes>
    </Suspense>
  );
}

function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem storageKey="eduhive-theme">
      <BrowserRouter>
        <AuthProvider>
          <SocketProvider>
            <AppRouter />
            <Toaster position="bottom-right" />
          </SocketProvider>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
