import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';
import { TrendingUp, Flame, Award, BookOpen, FileText } from 'lucide-react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

const BADGE_LABELS = {
  first_steps: { title: 'First Steps', desc: 'Complete your first lesson' },
  bookworm: { title: 'Bookworm', desc: 'Complete 10 lessons' },
  quiz_ace: { title: 'Quiz Ace', desc: 'Score 100% on a quiz' },
  quiz_master: { title: 'Quiz Master', desc: 'Attempt 5 quizzes' },
  note_taker: { title: 'Note Taker', desc: 'Create 5 study notes' },
  streak_starter: { title: 'Streak Starter', desc: 'Reach a 3-day streak' },
  streak_master: { title: 'Streak Master', desc: 'Reach a 7-day streak' }
};

export default function ProgressTracking() {
  const { user } = useAuth();
  const [progress, setProgress] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const res = await axios.get(`${API_URL}/api/progress/user/${user.user_id}`, { withCredentials: true });
        setProgress(res.data);
      } catch (err) {
        console.error('Progress load error:', err);
      } finally {
        setLoading(false);
      }
    };
    if (user?.user_id) load();
  }, [user]);

  if (loading) {
    return (
      <AppLayout title="Progress Tracking">
        <div className="eh-panel h-64 animate-pulse bg-muted/40" />
      </AppLayout>
    );
  }

  const contentCompleted = progress?.content_completed || [];
  const quizAttempts = progress?.quiz_attempts || [];
  const badges = progress?.badges || [];

  const quizChartData = quizAttempts.map((q, idx) => ({
    name: `Quiz ${idx + 1}`,
    accuracy: q.total_questions ? Math.round((q.score / q.total_questions) * 100) : 0
  }));

  const avgAccuracy = quizChartData.length
    ? Math.round(quizChartData.reduce((s, d) => s + d.accuracy, 0) / quizChartData.length)
    : 0;

  return (
    <AppLayout
      title="Learning Progress & Milestones"
      subtitle="Real-time analytics calculated from your completed lessons, quizzes, notes, and streaks"
    >
      <div className="space-y-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Lessons Completed</span>
              <BookOpen size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{contentCompleted.length}</p>
            <p className="text-xs text-muted-foreground mt-1">{progress?.total_study_time || 0} mins tracked</p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Quiz Accuracy</span>
              <TrendingUp size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{quizAttempts.length ? `${avgAccuracy}%` : '—'}</p>
            <p className="text-xs text-muted-foreground mt-1">{quizAttempts.length} quizzes attempted</p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Study Streak</span>
              <Flame size={16} className="text-amber-500" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{progress?.streak_days || 0} days</p>
            <p className="text-xs text-muted-foreground mt-1">Keep learning daily</p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Notes Created</span>
              <FileText size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{progress?.notes_created || 0}</p>
            <p className="text-xs text-muted-foreground mt-1">{badges.length} badges earned</p>
          </div>
        </div>

        {/* Quiz Accuracy Trend */}
        <div className="eh-panel p-6 space-y-4">
          <h2 className="eh-section-title">Quiz Accuracy Trend</h2>
          {quizChartData.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              No quiz attempts recorded yet. Complete quizzes to see your accuracy trend.
            </p>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={quizChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="accuracy" stroke="hsl(var(--primary))" fill="hsl(var(--primary) / 0.15)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Badges */}
        <div className="eh-panel p-6 space-y-4">
          <h2 className="eh-section-title">Achievements & Badges</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Object.entries(BADGE_LABELS).map(([id, info]) => {
              const earned = badges.includes(id);
              return (
                <div
                  key={id}
                  className={`p-4 rounded-xl border ${
                    earned ? 'border-primary/40 bg-primary/5' : 'border-border bg-muted/30 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <Award size={18} className={earned ? 'text-primary' : 'text-muted-foreground'} />
                    <span className={earned ? 'eh-badge-emerald text-[10px]' : 'eh-badge-slate text-[10px]'}>
                      {earned ? 'Earned' : 'Locked'}
                    </span>
                  </div>
                  <h4 className="font-heading font-semibold text-sm">{info.title}</h4>
                  <p className="text-xs text-muted-foreground mt-1">{info.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
