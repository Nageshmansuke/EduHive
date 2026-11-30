import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import { Trophy, Medal } from 'lucide-react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

export default function Leaderboard() {
  const { user } = useAuth();
  const [period, setPeriod] = useState('overall');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const res = await axios.get(`${API_URL}/api/leaderboard/${period}`, { withCredentials: true });
        setEntries(res.data || []);
      } catch (err) {
        console.error('Leaderboard load error:', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [period]);

  const pointsForPeriod = (entry) => {
    if (period === 'weekly') return entry.weekly_points || 0;
    if (period === 'monthly') return entry.monthly_points || 0;
    return entry.points || 0;
  };

  return (
    <AppLayout
      title="Student Leaderboard"
      subtitle="Transparent rankings earned from completed lessons, quizzes, notes, polls, and live sessions"
    >
      <div className="space-y-6 max-w-4xl">
        <div className="eh-panel p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {[
              { id: 'overall', label: 'All Time' },
              { id: 'weekly', label: 'Weekly' },
              { id: 'monthly', label: 'Monthly' }
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setPeriod(t.id)}
                className={`px-4 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  period === t.id
                    ? 'bg-foreground text-background'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            Scoring: +10 lesson · +20 max quiz · +5 note · +5 poll · +10 live session
          </span>
        </div>

        <div className="eh-panel overflow-hidden">
          {loading ? (
            <div className="p-8 space-y-3">
              {[1, 2, 3, 4].map((i) => <div key={i} className="h-14 rounded-xl bg-muted/50 animate-pulse" />)}
            </div>
          ) : entries.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Trophy size={28} className="mx-auto text-muted-foreground" />
              <p className="text-sm text-muted-foreground">No student rankings recorded yet.</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {entries.map((entry) => {
                const isMe = entry.user_id === user?.user_id;
                return (
                  <div
                    key={entry.user_id}
                    className={`px-5 py-4 flex items-center justify-between gap-4 ${
                      isMe ? 'bg-primary/5' : ''
                    }`}
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-heading font-bold text-sm shrink-0 ${
                        entry.rank <= 3 ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground'
                      }`}>
                        {entry.rank <= 3 ? <Medal size={16} /> : `#${entry.rank}`}
                      </div>
                      <img
                        src={entry.picture || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(entry.name || 's')}`}
                        alt={entry.name}
                        className="w-10 h-10 rounded-full object-cover border border-border bg-muted shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="font-heading font-semibold text-sm truncate">
                          {entry.name} {isMe && <span className="text-primary text-xs">(You)</span>}
                        </p>
                        <p className="text-xs text-muted-foreground">{entry.tier || 'BRONZE'} Tier</p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="font-heading font-bold text-base">{pointsForPeriod(entry)}</p>
                      <p className="text-[11px] text-muted-foreground">points</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
