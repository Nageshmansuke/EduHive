import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import ThemeToggle from '../components/ThemeToggle';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import {
  ArrowRight,
  BookOpen,
  Video,
  Brain,
  Sparkles,
  PenTool,
  FileText,
  BarChart3,
  Trophy,
  TrendingUp,
  CheckCircle2,
  Users,
  ShieldCheck,
  GraduationCap,
  Layers
} from 'lucide-react';

const FEATURES = [
  {
    icon: BookOpen,
    title: 'Structured Courses',
    desc: 'Admin-approved courses with organized video, PDF, and markdown lessons plus progress tracking.'
  },
  {
    icon: Video,
    title: 'Live Classrooms & Study Rooms',
    desc: 'Teacher-led official classrooms and student-created peer study rooms with WebRTC video, audio, and chat.'
  },
  {
    icon: PenTool,
    title: 'Real-Time Whiteboard',
    desc: 'Synchronized collaborative drawing, shapes, text, and snapshots with strict host-controlled permissions.'
  },
  {
    icon: Brain,
    title: 'AI Doubt Assistant',
    desc: 'Subject-aware academic explanations, step-by-step problem solving, and persistent conversation history.'
  },
  {
    icon: Sparkles,
    title: 'PDF Revision Sheets',
    desc: 'Upload educational PDFs to extract text and generate short notes, key definitions, and quick revision sheets.'
  },
  {
    icon: FileText,
    title: 'Shared Study Notes',
    desc: 'Keep personal notes private, share with specific collaborators, or publish to the community.'
  },
  {
    icon: BarChart3,
    title: 'Two-Tier Live Polls',
    desc: 'Separate Teacher Polls for classrooms and Student-only Polls enforced directly on the backend.'
  },
  {
    icon: TrendingUp,
    title: 'Progress & Leaderboard',
    desc: 'Real activity metrics, quiz accuracy trends, study streaks, badges, and transparent student rankings.'
  }
];

// Only for showing the project with the demo data. Never set this for a live site.
const DEMO_LOGIN = process.env.REACT_APP_DEMO_LOGIN === 'true';
const DEMO_ACCOUNTS = [
  { role: 'Student', email: 'liam.patel@eduhive.dev' },
  { role: 'Teacher', email: 'ava.chen@eduhive.dev' },
  { role: 'Admin', email: 'priya.admin@eduhive.dev' }
];

export default function Landing() {
  const { isAuthenticated, handleLogin, handleRegister } = useAuth();
  const navigate = useNavigate();

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/dashboard');
    }
  }, [isAuthenticated, navigate]);

  const openAuth = (mode) => {
    setAuthMode(mode);
    setAuthError('');
    setAuthModalOpen(true);
  };

  const onSubmitAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    try {
      if (authMode === 'login') {
        await handleLogin(email, password);
      } else {
        await handleRegister(email, password, name);
      }
    } catch (err) {
      setAuthError(err.message || 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Navigation */}
      <header className="sticky top-0 z-40 bg-card/90 backdrop-blur-md border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-foreground text-background flex items-center justify-center font-heading font-bold text-sm">
              EH
            </div>
            <span className="font-heading font-bold text-lg tracking-tight">EduHive</span>
          </Link>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-muted-foreground">
            <a href="#features" className="hover:text-foreground transition-colors">Platform</a>
            <a href="#roles" className="hover:text-foreground transition-colors">For Students & Teachers</a>
            <a href="#collaboration" className="hover:text-foreground transition-colors">Live & AI</a>
            <Link to="/about" className="hover:text-foreground transition-colors">How It Works</Link>
          </nav>

          <div className="flex items-center gap-3">
            <ThemeToggle />
            <button
              onClick={() => openAuth('login')}
              data-testid="landing-login-btn"
              className="eh-btn-ghost px-3.5 py-2"
            >
              Sign in
            </button>
            <button
              onClick={() => openAuth('register')}
              data-testid="landing-register-btn"
              className="eh-btn-primary px-4 py-2"
            >
              Get started
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="bg-card border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-16 sm:py-24 grid lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-muted text-xs font-semibold text-foreground border border-border">
              <span className="w-2 h-2 rounded-full bg-primary" />
              Collaborative AI-Powered Learning Ecosystem
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-heading font-extrabold tracking-tight leading-[1.08] text-foreground">
              Where structured courses, live classrooms, and AI revision come together.
            </h1>
            <p className="text-base sm:text-lg text-muted-foreground max-w-2xl leading-relaxed">
              EduHive connects students, teachers, and administrators in one calm, organized workspace. Teach live on synchronized whiteboards, turn dense PDFs into revision sheets, and track genuine learning progress.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                onClick={() => openAuth('register')}
                className="eh-btn-primary px-6 py-3 text-base"
              >
                Create free account
                <ArrowRight size={18} />
              </button>
              <Link
                to="/about"
                className="eh-btn-outline px-6 py-3 text-base"
              >
                How EduHive works
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="eh-panel p-6 sm:p-8 space-y-6 bg-background">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Workspace Roles</p>
                  <p className="text-lg font-heading font-bold mt-0.5">Three dedicated experiences</p>
                </div>
                <Layers size={20} className="text-primary" />
              </div>

              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-card border border-border flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <GraduationCap size={18} />
                  </div>
                  <div>
                    <h3 className="font-heading font-semibold text-sm">Student Workspace</h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Enroll in courses, join live classes or peer study rooms, summarize PDFs, solve doubts with AI, and track streaks.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-card border border-border flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Users size={18} />
                  </div>
                  <div>
                    <h3 className="font-heading font-semibold text-sm">Teacher Studio</h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Publish courses & materials, host official classrooms, control the live whiteboard, share notes, and run classroom polls.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-card border border-border flex items-start gap-3.5">
                  <div className="w-9 h-9 rounded-lg bg-foreground/10 text-foreground flex items-center justify-center shrink-0">
                    <ShieldCheck size={18} />
                  </div>
                  <div>
                    <h3 className="font-heading font-semibold text-sm">Admin Control</h3>
                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                      Approve courses, manage accounts, block/unblock users, moderate public content, and review audit logs.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Platform Features Grid */}
      <section id="features" className="py-20 max-w-7xl mx-auto px-4 sm:px-8">
        <div className="max-w-2xl mb-12">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary mb-2">Platform Capabilities</p>
          <h2 className="text-3xl sm:text-4xl font-heading font-bold tracking-tight">
            Built for real academic workflows, not superficial checklists.
          </h2>
          <p className="text-muted-foreground mt-3 text-base leading-relaxed">
            Every module in EduHive is backed by persistent database storage, role-based authorization, and real-time synchronization.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div key={f.title} className="eh-panel p-6 flex flex-col justify-between hover:border-foreground/30 transition-colors">
                <div>
                  <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center text-foreground mb-4">
                    <Icon size={20} strokeWidth={1.8} />
                  </div>
                  <h3 className="font-heading font-semibold text-base mb-2">{f.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Student & Teacher Benefits */}
      <section id="roles" className="py-20 bg-card border-y border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-8">
          <div className="grid md:grid-cols-2 gap-8">
            <div className="p-8 rounded-2xl bg-background border border-border space-y-5">
              <span className="eh-badge-cobalt">For Students</span>
              <h3 className="text-2xl font-heading font-bold">Learn together, revise faster, and see where you stand.</h3>
              <ul className="space-y-3 text-sm text-muted-foreground">
                {[
                  'Enroll in approved courses and track completed vs. pending lessons',
                  'Create private peer study rooms with video, chat, and shared whiteboards',
                  'Convert large lecture PDFs into structured short notes and revision Q&A',
                  'Participate in both teacher classroom polls and student-only polls',
                  'Earn transparent leaderboard points from real learning activities'
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 size={17} className="text-primary shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-8 rounded-2xl bg-background border border-border space-y-5">
              <span className="eh-badge-emerald">For Teachers</span>
              <h3 className="text-2xl font-heading font-bold">Full classroom authority with zero setup friction.</h3>
              <ul className="space-y-3 text-sm text-muted-foreground">
                {[
                  'Create, edit, and organize courses with PDF, video, and markdown materials',
                  'Host official live classrooms with participant management and screen sharing',
                  'Lead real-time whiteboards where students view live unless granted draw rights',
                  'Publish course-scoped or public teaching notes and conduct teacher polls',
                  'Use the AI assistant & PDF summarizer to draft lesson outlines and quizzes'
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 size={17} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Collaboration & AI Showcase */}
      <section id="collaboration" className="py-20 max-w-7xl mx-auto px-4 sm:px-8 space-y-12">
        <div className="grid lg:grid-cols-2 gap-8 items-center">
          <div className="space-y-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">Live Classrooms & Whiteboard</p>
            <h2 className="text-3xl font-heading font-bold">Real-time collaboration with clear classroom permissions.</h2>
            <p className="text-muted-foreground leading-relaxed">
              Teachers lead official classrooms with WebRTC video/audio, screen sharing, and an interactive whiteboard where students observe live in real time. Need peer collaboration? Students can spin up separate study rooms with their friends anytime.
            </p>
          </div>
          <div className="eh-panel p-6 grid grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-muted/60">
              <Video size={20} className="text-primary mb-2" />
              <p className="font-heading font-semibold text-sm">WebRTC Video & Screen Share</p>
              <p className="text-xs text-muted-foreground mt-1">Low-latency peer audio, video, and screen presentation.</p>
            </div>
            <div className="p-4 rounded-xl bg-muted/60">
              <PenTool size={20} className="text-primary mb-2" />
              <p className="font-heading font-semibold text-sm">Vector Stroke Sync</p>
              <p className="text-xs text-muted-foreground mt-1">Pen, shapes, text, undo/redo, and PNG snapshots.</p>
            </div>
            <div className="p-4 rounded-xl bg-muted/60">
              <Brain size={20} className="text-primary mb-2" />
              <p className="font-heading font-semibold text-sm">Gemini AI Tutor</p>
              <p className="text-xs text-muted-foreground mt-1">Subject-focused explanations with saved chat history.</p>
            </div>
            <div className="p-4 rounded-xl bg-muted/60">
              <Trophy size={20} className="text-primary mb-2" />
              <p className="font-heading font-semibold text-sm">Verified Progress</p>
              <p className="text-xs text-muted-foreground mt-1">Streaks, quiz accuracy, and weekly/monthly ranks.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-card border-t border-border py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-foreground text-background flex items-center justify-center font-heading font-bold text-xs">
              EH
            </div>
            <span className="font-heading font-bold text-base">EduHive</span>
            <span className="text-xs text-muted-foreground ml-2">Collaborative Learning Platform</span>
          </div>
          <div className="flex items-center gap-6 text-sm text-muted-foreground">
            <Link to="/about" className="hover:text-foreground transition-colors">How It Works</Link>
            <button onClick={() => openAuth('login')} className="hover:text-foreground transition-colors">Sign In</button>
            <button onClick={() => openAuth('register')} className="hover:text-foreground transition-colors">Register</button>
          </div>
        </div>
      </footer>

      {/* Auth Dialog */}
      <Dialog open={authModalOpen} onOpenChange={setAuthModalOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-xl font-bold">
              {authMode === 'login' ? 'Sign in to EduHive' : 'Create your EduHive account'}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={onSubmitAuth} className="space-y-4 mt-2">
            {authError && (
              <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-sm">
                {authError}
              </div>
            )}

            {authMode === 'login' && (
              <p className="text-xs text-muted-foreground">
                Students, teachers and admins all sign in here. Your account decides which workspace opens.
              </p>
            )}

            {authMode === 'login' && DEMO_LOGIN && (
              <div>
                <p className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Fill in a demo account</p>
                <div className="grid grid-cols-3 gap-2">
                  {DEMO_ACCOUNTS.map((a) => (
                    <button
                      key={a.role}
                      type="button"
                      onClick={() => { setEmail(a.email); setPassword('Demo@12345'); setAuthError(''); }}
                      className="eh-btn-outline py-2 text-xs"
                    >
                      {a.role}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {authMode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Aarav Kulkarni"
                    className="eh-input"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  New accounts start as students. If you teach, ask an EduHive admin to change your role after you sign up.
                </p>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="eh-input"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="eh-input"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="eh-btn-primary w-full py-2.5"
            >
              {submitting ? 'Please wait...' : authMode === 'login' ? 'Sign in' : 'Create account'}
            </button>

            <div className="text-center text-xs text-muted-foreground pt-1">
              {authMode === 'login' ? (
                <>
                  New to EduHive?{' '}
                  <button type="button" onClick={() => { setAuthMode('register'); setAuthError(''); }} className="text-primary font-semibold hover:underline">
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button type="button" onClick={() => { setAuthMode('login'); setAuthError(''); }} className="text-primary font-semibold hover:underline">
                    Sign in
                  </button>
                </>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
