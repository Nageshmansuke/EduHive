import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import {
  BookOpen,
  Video,
  Brain,
  Sparkles,
  FileText,
  Trophy,
  TrendingUp,
  Users,
  CheckCircle,
  Clock,
  ArrowRight,
  PenTool,
  BarChart3,
  Award,
  Flame,
  GraduationCap,
  ShieldCheck
} from 'lucide-react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

export default function Dashboard() {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState({
    courses: [],
    enrolledCourses: [],
    groups: [],
    liveSessions: [],
    notes: [],
    progress: null,
    leaderboardRank: null,
    polls: [],
    adminAnalytics: null
  });

  useEffect(() => {
    const fetchDashboard = async () => {
      setLoading(true);
      try {
        if (user?.role === 'ADMIN') {
          const [analyticsRes, sessionsRes, coursesRes] = await Promise.all([
            axios.get(`${API_URL}/api/admin/analytics`, { withCredentials: true }),
            axios.get(`${API_URL}/api/live-sessions`, { withCredentials: true }),
            axios.get(`${API_URL}/api/courses?status=PENDING`, { withCredentials: true })
          ]);
          setData((prev) => ({
            ...prev,
            adminAnalytics: analyticsRes.data,
            liveSessions: sessionsRes.data || [],
            courses: coursesRes.data || []
          }));
        } else if (user?.role === 'TEACHER') {
          const [coursesRes, sessionsRes, notesRes, pollsRes] = await Promise.all([
            axios.get(`${API_URL}/api/courses?mine=true`, { withCredentials: true }),
            axios.get(`${API_URL}/api/live-sessions?room_type=CLASSROOM`, { withCredentials: true }),
            axios.get(`${API_URL}/api/notes?user_id=${user.user_id}`, { withCredentials: true }),
            axios.get(`${API_URL}/api/polls`, { withCredentials: true })
          ]);
          setData((prev) => ({
            ...prev,
            courses: coursesRes.data || [],
            liveSessions: sessionsRes.data || [],
            notes: notesRes.data || [],
            polls: pollsRes.data || []
          }));
        } else {
          const [coursesRes, enrolledRes, sessionsRes, notesRes, progressRes, lbRes, groupsRes] = await Promise.all([
            axios.get(`${API_URL}/api/courses`, { withCredentials: true }),
            axios.get(`${API_URL}/api/courses/enrolled/mine`, { withCredentials: true }),
            axios.get(`${API_URL}/api/live-sessions`, { withCredentials: true }),
            axios.get(`${API_URL}/api/notes`, { withCredentials: true }),
            axios.get(`${API_URL}/api/progress/user/${user.user_id}`, { withCredentials: true }),
            axios.get(`${API_URL}/api/leaderboard/overall`, { withCredentials: true }),
            axios.get(`${API_URL}/api/study-groups`, { withCredentials: true }).catch(() => ({ data: [] }))
          ]);
          const rankIdx = (lbRes.data || []).findIndex((e) => e.user_id === user.user_id);
          setData((prev) => ({
            ...prev,
            courses: coursesRes.data || [],
            enrolledCourses: enrolledRes.data || [],
            groups: groupsRes.data || [],
            liveSessions: sessionsRes.data || [],
            notes: notesRes.data || [],
            progress: progressRes.data,
            leaderboardRank: rankIdx >= 0 ? rankIdx + 1 : null
          }));
        }
      } catch (err) {
        console.error('Dashboard load error:', err);
      } finally {
        setLoading(false);
      }
    };

    if (user?.user_id) {
      fetchDashboard();
    }
  }, [user]);

  if (loading) {
    return (
      <AppLayout title="Dashboard" subtitle="Loading your workspace...">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="eh-panel p-6 h-28 animate-pulse bg-muted/50" />
          ))}
        </div>
      </AppLayout>
    );
  }

  // ADMIN DASHBOARD
  if (user?.role === 'ADMIN') {
    const a = data.adminAnalytics || {};
    return (
      <AppLayout
        title={`Welcome back, ${user.name}`}
        subtitle="Platform administration, approvals, and system oversight"
      >
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-muted-foreground text-xs font-semibold uppercase tracking-wider">
                <span>Total Students</span>
                <GraduationCap size={16} className="text-primary" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{a.users?.students ?? 0}</p>
              <p className="text-xs text-muted-foreground mt-1">{a.users?.teachers ?? 0} teachers registered</p>
            </div>
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-muted-foreground text-xs font-semibold uppercase tracking-wider">
                <span>Total Courses</span>
                <BookOpen size={16} className="text-primary" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{a.courses?.total ?? 0}</p>
              <p className="text-xs text-muted-foreground mt-1">{a.courses?.approved ?? 0} approved</p>
            </div>
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-muted-foreground text-xs font-semibold uppercase tracking-wider">
                <span>Pending Approvals</span>
                <Clock size={16} className="text-amber-500" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{a.courses?.pending ?? 0}</p>
              <Link to="/admin/approvals" className="text-xs text-primary font-semibold hover:underline mt-1 inline-block">
                Review queue →
              </Link>
            </div>
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-muted-foreground text-xs font-semibold uppercase tracking-wider">
                <span>Active Live Sessions</span>
                <Video size={16} className="text-emerald-500" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{data.liveSessions.length}</p>
              <p className="text-xs text-muted-foreground mt-1">{a.notes?.total ?? 0} total study notes</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 eh-panel p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="eh-section-title">Recent Registrations</h2>
                <Link to="/admin/users" className="text-xs font-semibold text-primary hover:underline">
                  Manage all users
                </Link>
              </div>
              {a.recent_users?.length ? (
                <div className="divide-y divide-border">
                  {a.recent_users.slice(0, 6).map((u) => (
                    <div key={u.user_id} className="py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{u.name}</p>
                        <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                      </div>
                      <span className="eh-badge-slate shrink-0">{u.role}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No recent registrations.</p>
              )}
            </div>

            <div className="eh-panel p-6 space-y-4">
              <h2 className="eh-section-title">Admin Quick Actions</h2>
              <div className="space-y-2.5">
                <Link to="/admin/users" className="flex items-center justify-between p-3.5 rounded-xl border border-border hover:bg-muted/60 transition-colors">
                  <div className="flex items-center gap-3">
                    <Users size={18} className="text-primary" />
                    <span className="text-sm font-medium">Manage & Block Users</span>
                  </div>
                  <ArrowRight size={15} className="text-muted-foreground" />
                </Link>
                <Link to="/admin/approvals" className="flex items-center justify-between p-3.5 rounded-xl border border-border hover:bg-muted/60 transition-colors">
                  <div className="flex items-center gap-3">
                    <CheckCircle size={18} className="text-emerald-600" />
                    <span className="text-sm font-medium">Course Approval Queue</span>
                  </div>
                  <ArrowRight size={15} className="text-muted-foreground" />
                </Link>
                <Link to="/admin/analytics" className="flex items-center justify-between p-3.5 rounded-xl border border-border hover:bg-muted/60 transition-colors">
                  <div className="flex items-center gap-3">
                    <ShieldCheck size={18} className="text-foreground" />
                    <span className="text-sm font-medium">Analytics & Audit Logs</span>
                  </div>
                  <ArrowRight size={15} className="text-muted-foreground" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </AppLayout>
    );
  }

  // TEACHER DASHBOARD
  if (user?.role === 'TEACHER') {
    const approvedCount = data.courses.filter((c) => c.status === 'APPROVED').length;
    const pendingCount = data.courses.filter((c) => c.status === 'PENDING').length;
    const totalEnrolled = data.courses.reduce((sum, c) => sum + (c.enrolled_students || 0), 0);

    return (
      <AppLayout
        title={`Welcome, ${user.name}`}
        subtitle="Your courses, live classrooms, teaching notes, and polls"
      >
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <span>My Courses</span>
                <BookOpen size={16} className="text-primary" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{data.courses.length}</p>
              <p className="text-xs text-muted-foreground mt-1">{approvedCount} approved · {pendingCount} pending</p>
            </div>
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <span>Enrolled Students</span>
                <Users size={16} className="text-primary" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{totalEnrolled}</p>
              <p className="text-xs text-muted-foreground mt-1">Across all your courses</p>
            </div>
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <span>Active Classrooms</span>
                <Video size={16} className="text-emerald-500" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{data.liveSessions.length}</p>
              <Link to="/video-classroom" className="text-xs text-primary font-semibold hover:underline mt-1 inline-block">
                Manage classrooms →
              </Link>
            </div>
            <div className="eh-panel p-5">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <span>Teacher Notes & Polls</span>
                <FileText size={16} className="text-primary" />
              </div>
              <p className="text-3xl font-heading font-bold mt-2">{data.notes.length}</p>
              <p className="text-xs text-muted-foreground mt-1">{data.polls.length} teacher polls created</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 eh-panel p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="eh-section-title">My Courses</h2>
                <Link to="/teacher/courses" className="text-xs font-semibold text-primary hover:underline">
                  Manage courses →
                </Link>
              </div>
              {data.courses.length ? (
                <div className="divide-y divide-border">
                  {data.courses.slice(0, 5).map((course) => (
                    <Link
                      key={course.course_id}
                      to={`/courses/${course.course_id}`}
                      className="py-3.5 flex items-center justify-between gap-4 hover:bg-muted/40 px-2 rounded-xl transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{course.title}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {course.category} · {course.enrolled_students || 0} students enrolled
                        </p>
                      </div>
                      <span className={course.status === 'APPROVED' ? 'eh-badge-emerald' : 'eh-badge-slate'}>
                        {course.status}
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="py-8 text-center space-y-3">
                  <p className="text-sm text-muted-foreground">You haven't created any courses yet.</p>
                  <Link to="/teacher/courses" className="eh-btn-primary px-4 py-2 inline-flex">
                    Create your first course
                  </Link>
                </div>
              )}
            </div>

            <div className="eh-panel p-6 space-y-4">
              <h2 className="eh-section-title">Teaching Toolkit</h2>
              <div className="space-y-2.5">
                {[
                  { to: '/video-classroom', icon: Video, label: 'Start Live Classroom' },
                  { to: '/whiteboard', icon: PenTool, label: 'Open Classroom Whiteboard' },
                  { to: '/notes', icon: FileText, label: 'Manage Teacher Notes' },
                  { to: '/polls', icon: BarChart3, label: 'Create Teacher Poll' },
                  { to: '/ai-assistant', icon: Brain, label: 'AI Teaching Assistant' },
                  { to: '/summary', icon: Sparkles, label: 'PDF Summary & Notes' }
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="flex items-center justify-between p-3 rounded-xl border border-border hover:bg-muted/60 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <Icon size={17} className="text-primary" />
                        <span className="text-sm font-medium">{item.label}</span>
                      </div>
                      <ArrowRight size={15} className="text-muted-foreground" />
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </AppLayout>
    );
  }

  // STUDENT DASHBOARD
  const progress = data.progress || {};
  const quizAttempts = progress.quiz_attempts || [];
  const avgQuizAccuracy = quizAttempts.length
    ? Math.round(
      (quizAttempts.reduce((acc, q) => acc + (q.total_questions ? q.score / q.total_questions : 0), 0) /
        quizAttempts.length) *
      100
    )
    : 0;

  return (
    <AppLayout
      title={`Welcome back, ${user?.name}`}
      subtitle="Your enrolled courses, live sessions, study notes, and learning progress"
    >
      <div className="space-y-8">
        {/* Group study: the main reason to be here */}
        <section className="eh-panel p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="eh-section-title">Study with your friends</h2>
              <p className="text-sm text-muted-foreground mt-1">Call, chat, draw and share notes together, even when you live far apart.</p>
            </div>
            <Link to="/groups" className="eh-btn-primary px-4 py-2 shrink-0"><Users size={16} /> {data.groups.length ? 'All groups' : 'Start a group'}</Link>
          </div>
          {data.groups.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.groups.slice(0, 3).map((g) => (
                <Link key={g.group_id} to={`/groups/${g.group_id}`} className="p-4 rounded-xl border border-border hover:border-foreground/30 transition-colors">
                  <p className="text-sm font-semibold truncate">{g.name}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {g.members.length} members{g.in_call > 0 && <span className="text-emerald-600 dark:text-emerald-400 font-semibold"> · {g.in_call} in a call now</span>}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Top Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Enrolled Courses</span>
              <BookOpen size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{data.enrolledCourses.length}</p>
            <p className="text-xs text-muted-foreground mt-1">{data.courses.length} approved available</p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Lessons & Quizzes</span>
              <TrendingUp size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{progress.content_completed?.length || 0}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {quizAttempts.length ? `${avgQuizAccuracy}% avg quiz accuracy` : 'No quizzes attempted yet'}
            </p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Study Streak & Badges</span>
              <Flame size={16} className="text-amber-500" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{progress.streak_days || 0}d</p>
            <p className="text-xs text-muted-foreground mt-1">{progress.badges?.length || 0} milestone badges</p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Leaderboard Rank</span>
              <Trophy size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">
              {data.leaderboardRank ? `#${data.leaderboardRank}` : '—'}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {user?.points || 0} pts · {user?.tier || 'BRONZE'}
            </p>
          </div>
        </div>

        {/* Main Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Enrolled & Available Courses */}
            <div className="eh-panel p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="eh-section-title">
                  {data.enrolledCourses.length ? 'Your Enrolled Courses' : 'Available Courses'}
                </h2>
                <Link to="/courses" className="text-xs font-semibold text-primary hover:underline">
                  Browse all courses →
                </Link>
              </div>
              {(data.enrolledCourses.length ? data.enrolledCourses : data.courses).length ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(data.enrolledCourses.length ? data.enrolledCourses : data.courses).slice(0, 4).map((course) => (
                    <Link
                      key={course.course_id}
                      to={`/courses/${course.course_id}`}
                      className="p-4 rounded-xl border border-border hover:border-foreground/30 transition-colors flex flex-col justify-between gap-3"
                    >
                      <div>
                        <span className="eh-badge-slate mb-2">{course.category}</span>
                        <h3 className="font-heading font-semibold text-sm line-clamp-1">{course.title}</h3>
                        <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{course.description}</p>
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground pt-2 border-t border-border">
                        <span>{course.instructor_name}</span>
                        <span className="text-primary font-semibold">
                          {course.is_enrolled ? 'Continue →' : 'View →'}
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground py-4">No approved courses available yet.</p>
              )}
            </div>

            {/* Live Classes & Study Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="eh-panel p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="eh-section-title">Live Sessions</h2>
                  <Link to="/video-classroom" className="text-xs font-semibold text-primary hover:underline">
                    Open rooms
                  </Link>
                </div>
                {data.liveSessions.length ? (
                  <div className="space-y-2.5">
                    {data.liveSessions.slice(0, 3).map((s) => (
                      <Link
                        key={s.session_id}
                        to="/video-classroom"
                        className="block p-3 rounded-xl bg-muted/50 border border-border hover:border-foreground/25"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold truncate">{s.title}</span>
                          <span className="eh-badge-emerald text-[10px]">{s.room_type === 'CLASSROOM' ? 'Class' : 'Study'}</span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">Host: {s.host_name}</p>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground py-4">No active live sessions right now.</p>
                )}
              </div>

              <div className="eh-panel p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="eh-section-title">Recent Study Notes</h2>
                  <Link to="/notes" className="text-xs font-semibold text-primary hover:underline">
                    All notes
                  </Link>
                </div>
                {data.notes.length ? (
                  <div className="space-y-2.5">
                    {data.notes.slice(0, 3).map((n) => (
                      <Link
                        key={n.note_id}
                        to="/notes"
                        className="block p-3 rounded-xl bg-muted/50 border border-border hover:border-foreground/25"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold truncate">{n.title}</span>
                          <span className="eh-badge-slate text-[10px]">{n.is_public ? 'Public' : 'Private'}</span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">By {n.user_name}</p>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground py-4">No study notes yet. Create your first note!</p>
                )}
              </div>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="eh-panel p-6 space-y-4 h-fit">
            <h2 className="eh-section-title">Quick Access</h2>
            <div className="space-y-2.5">
              {[
                { to: '/ai-assistant', icon: Brain, label: 'Ask AI Doubt Assistant' },
                { to: '/summary', icon: Sparkles, label: 'Summarize a PDF' },
                { to: '/video-classroom', icon: Video, label: 'Join or Create Study Room' },
                { to: '/whiteboard', icon: PenTool, label: 'Collaborative Whiteboard' },
                { to: '/polls', icon: BarChart3, label: 'Vote in Live Polls' },
                { to: '/progress', icon: Award, label: 'View Progress & Badges' }
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className="flex items-center justify-between p-3 rounded-xl border border-border hover:bg-muted/60 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <Icon size={17} className="text-primary" />
                      <span className="text-sm font-medium">{item.label}</span>
                    </div>
                    <ArrowRight size={15} className="text-muted-foreground" />
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
