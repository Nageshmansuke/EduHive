import React from 'react';
import { Link } from 'react-router-dom';
import ThemeToggle from '../components/ThemeToggle';
import {
  ArrowLeft,
  BookOpen,
  Video,
  PenTool,
  Brain,
  Sparkles,
  FileText,
  BarChart3,
  TrendingUp,
  ShieldCheck,
  GraduationCap,
  Users
} from 'lucide-react';

const STEPS = [
  {
    step: '01',
    title: 'Join with your role',
    desc: 'Register as a student and start at once. Teachers choose their subjects and an admin approves them, so students know who is teaching.',
    icon: Users
  },
  {
    step: '02',
    title: 'Create, approve, and enroll in courses',
    desc: 'Teachers build courses with video, PDF, and markdown lessons. Admins review and approve courses before students enroll and track lesson completion.',
    icon: BookOpen
  },
  {
    step: '03',
    title: 'Study in a group, from anywhere',
    desc: 'Create a private group, send friends the invite link, and meet online with video, a shared whiteboard, chat and notes. Teachers run live classes for their own courses.',
    icon: Video
  },
  {
    step: '04',
    title: 'Summarize PDFs and solve doubts with AI',
    desc: 'Upload dense educational PDFs to extract text into structured short notes and revision sheets, or ask the subject-aware AI assistant.',
    icon: Sparkles
  },
  {
    step: '05',
    title: 'Share notes, vote in polls, and track progress',
    desc: 'Keep personal notes private or share them publicly. Participate in classroom or student-only polls and watch real activity build your progress and rank.',
    icon: TrendingUp
  }
];

export default function About() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 bg-card/90 backdrop-blur-md border-b border-border">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-foreground text-background flex items-center justify-center font-heading font-bold text-sm">
              EH
            </div>
            <span className="font-heading font-bold text-lg tracking-tight">EduHive</span>
          </Link>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link to="/" className="eh-btn-outline px-4 py-2">
              <ArrowLeft size={16} />
              Back to Home
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-16 space-y-16">
        <div className="space-y-4 max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">How EduHive Works</p>
          <h1 className="text-4xl sm:text-5xl font-heading font-extrabold tracking-tight">
            A clear workflow from first login to exam revision.
          </h1>
          <p className="text-base sm:text-lg text-muted-foreground leading-relaxed">
            EduHive separates official instruction from peer collaboration while keeping every note, summary, poll, and progress milestone connected.
          </p>
        </div>

        <div className="space-y-4">
          {STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.step} className="eh-panel p-6 sm:p-8 flex flex-col sm:flex-row gap-6 items-start">
                <div className="flex items-center gap-4 shrink-0">
                  <span className="font-heading font-extrabold text-2xl text-primary">{item.step}</span>
                  <div className="w-11 h-11 rounded-xl bg-muted flex items-center justify-center text-foreground">
                    <Icon size={20} />
                  </div>
                </div>
                <div>
                  <h2 className="font-heading font-bold text-xl mb-2">{item.title}</h2>
                  <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">{item.desc}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="eh-panel p-6 space-y-3">
            <GraduationCap size={22} className="text-primary" />
            <h3 className="font-heading font-bold text-lg">Student Permissions</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Create private study groups, enroll in approved courses, vote in teacher & student polls, manage private/public notes, and track personal analytics.
            </p>
          </div>
          <div className="eh-panel p-6 space-y-3">
            <PenTool size={22} className="text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-heading font-bold text-lg">Teacher Authority</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Work inside your own subjects and courses: edit lessons, host live classrooms, control whiteboard drawing permissions, share course notes, and run classroom polls.
            </p>
          </div>
          <div className="eh-panel p-6 space-y-3">
            <ShieldCheck size={22} className="text-foreground" />
            <h3 className="font-heading font-bold text-lg">Admin Governance</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Approve teachers, courses and lessons, block/unblock accounts, moderate public notes or polls, and inspect full audit logs.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
