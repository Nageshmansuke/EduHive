import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import AppLayout from '../components/AppLayout';
import CourseSelect from '../components/CourseSelect';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { BarChart3, Plus, CheckCircle2, Lock, X } from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const PAGE_SIZE = 50;

const mergeUniqueById = (existing, incoming, key) => {
  const seen = new Set(existing.map((item) => item[key]));
  const next = [...existing];
  for (const item of incoming) {
    if (!seen.has(item[key])) {
      seen.add(item[key]);
      next.push(item);
    }
  }
  return next;
};

export default function Polls() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const isTeacher = user?.role === 'TEACHER';

  const [polls, setPolls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [pollTab, setPollTab] = useState(isTeacher ? 'TEACHER' : 'ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [durationMinutes, setDurationMinutes] = useState('');
  const [courseId, setCourseId] = useState('');
  const [creating, setCreating] = useState(false);

  const loadPolls = useCallback(async (targetPage = 1, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const params = { page: targetPage, limit: PAGE_SIZE };
      if (!isTeacher && (pollTab === 'TEACHER' || pollTab === 'STUDENT')) {
        params.poll_type = pollTab;
      }
      const res = await axios.get(`${API_URL}/api/polls`, { params, withCredentials: true });
      const incoming = Array.isArray(res.data) ? res.data : [];
      setPolls((prev) => (append ? mergeUniqueById(prev, incoming, 'poll_id') : incoming));
      setPage(targetPage);
      setHasMore(res.headers['x-has-more'] === 'true');
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to load polls';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [isTeacher, pollTab]);

  useEffect(() => {
    loadPolls(1, false);
  }, [loadPolls]);

  useEffect(() => {
    if (!socket) return;
    // Broadcasts go to everyone, so they never contain anyone's own vote: keep ours.
    const onUpdated = (updated) => {
      setPolls((prev) => prev.map((p) => (p.poll_id === updated.poll_id ? { ...updated, my_vote: p.my_vote } : p)));
    };
    socket.on('poll_updated', onUpdated);
    socket.on('poll_closed', onUpdated);
    return () => {
      socket.off('poll_updated', onUpdated);
      socket.off('poll_closed', onUpdated);
    };
  }, [socket]);

  // Subscribe to the polls on screen; again after a reconnect, when rooms are lost.
  const pollIds = useMemo(() => polls.map((p) => p.poll_id).join(','), [polls]);
  useEffect(() => {
    if (!socket || !pollIds) return undefined;
    const poll_ids = pollIds.split(',');
    const subscribe = () => socket.emit('join_poll_rooms', { poll_ids });
    if (socket.connected) subscribe();
    socket.on('connect', subscribe);
    return () => {
      socket.off('connect', subscribe);
      socket.emit('leave_poll_rooms', { poll_ids });
    };
  }, [socket, pollIds]);

  const handleCreatePoll = async (e) => {
    e.preventDefault();
    const cleanOpts = options.map((o) => o.trim()).filter(Boolean);
    if (cleanOpts.length < 2) {
      toast.error('Provide at least 2 options');
      return;
    }
    setCreating(true);
    try {
      await axios.post(
        `${API_URL}/api/polls`,
        {
          question,
          options: cleanOpts,
          course_id: courseId || undefined,
          duration_minutes: durationMinutes ? parseInt(durationMinutes, 10) : undefined
        },
        { withCredentials: true }
      );
      toast.success(isTeacher ? 'Teacher poll published' : 'Student poll created');
      setQuestion('');
      setOptions(['', '']);
      setDurationMinutes('');
      setModalOpen(false);
      loadPolls();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to create poll');
    } finally {
      setCreating(false);
    }
  };

  const handleVote = async (pollId, optionId) => {
    try {
      const res = await axios.post(
        `${API_URL}/api/polls/${pollId}/vote`,
        { option_id: optionId },
        { withCredentials: true }
      );
      setPolls((prev) => prev.map((p) => (p.poll_id === pollId ? res.data : p)));
      toast.success('Vote recorded');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to vote');
    }
  };

  const handleClosePoll = async (pollId) => {
    try {
      const res = await axios.patch(`${API_URL}/api/polls/${pollId}/close`, {}, { withCredentials: true });
      setPolls((prev) => prev.map((p) => (p.poll_id === pollId ? res.data : p)));
      toast.success('Poll closed');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to close poll');
    }
  };

  return (
    <AppLayout
      title={isTeacher ? 'Teacher Polls' : 'Live Polls'}
      subtitle={
        isTeacher
          ? 'Create classroom polls and review student responses in real time'
          : 'Vote in teacher classroom polls and student-only community polls'
      }
    >
      <div className="space-y-6">
        <div className="eh-panel p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            {!isTeacher ? (
              <>
                {[
                  { id: 'ALL', label: 'All Polls' },
                  { id: 'TEACHER', label: 'Teacher Polls' },
                  { id: 'STUDENT', label: 'Student Polls' }
                ].map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setPollTab(t.id)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                      pollTab === t.id
                        ? 'bg-foreground text-background'
                        : 'bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </>
            ) : (
              <span className="eh-badge-cobalt">Teacher Classroom Polls (Student-only polls are hidden)</span>
            )}
          </div>

          <button onClick={() => setModalOpen(true)} className="eh-btn-primary px-4 py-2">
            <Plus size={16} />
            {isTeacher ? 'New Teacher Poll' : 'New Student Poll'}
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[1, 2].map((i) => <div key={i} className="eh-panel h-56 animate-pulse bg-muted/40" />)}
          </div>
        ) : polls.length === 0 ? (
          <div className="eh-panel p-12 text-center space-y-2">
            <BarChart3 size={28} className="mx-auto text-muted-foreground" />
            <h3 className="font-heading font-semibold text-base">No polls available</h3>
            <p className="text-sm text-muted-foreground">Create a poll to gather live responses.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {polls.map((poll) => {
              const totalVotes = (poll.options || []).reduce((sum, o) => sum + (o.votes || 0), 0);
              const myVote = poll.my_vote;
              const canClose = poll.is_active && (poll.created_by === user?.user_id || user?.role === 'ADMIN');

              return (
                <div key={poll.poll_id} className="eh-panel p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className={poll.poll_type === 'TEACHER' ? 'eh-badge-cobalt' : 'eh-badge-emerald'}>
                          {poll.poll_type === 'TEACHER' ? 'Teacher Poll' : 'Student Poll'}
                        </span>
                        <span className={poll.is_active ? 'eh-badge-slate' : 'text-xs text-muted-foreground flex items-center gap-1'}>
                          {!poll.is_active && <Lock size={11} />}
                          {poll.is_active ? 'Active' : 'Closed'}
                        </span>
                      </div>
                      <h3 className="font-heading font-bold text-base pt-1">{poll.question}</h3>
                      <p className="text-xs text-muted-foreground">
                        By {poll.created_by_name || 'Member'} · {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
                      </p>
                    </div>
                    {canClose && (
                      <button
                        onClick={() => handleClosePoll(poll.poll_id)}
                        className="eh-btn-outline px-3 py-1 text-xs shrink-0"
                      >
                        Close
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {(poll.options || []).map((opt) => {
                      const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
                      const isMyChoice = myVote === opt.option_id;
                      const canVote = user?.role === 'STUDENT' && poll.is_active && !myVote;

                      return (
                        <button
                          key={opt.option_id}
                          type="button"
                          disabled={!canVote}
                          onClick={() => canVote && handleVote(poll.poll_id, opt.option_id)}
                          className={`w-full text-left p-3 rounded-xl border relative overflow-hidden transition-colors ${
                            isMyChoice
                              ? 'border-primary bg-primary/5'
                              : canVote
                              ? 'border-border hover:border-foreground/40 cursor-pointer'
                              : 'border-border cursor-default'
                          }`}
                        >
                          <div
                            className="absolute inset-y-0 left-0 bg-primary/10 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                          <div className="relative z-10 flex items-center justify-between gap-2 text-sm">
                            <span className="font-medium flex items-center gap-2">
                              {isMyChoice && <CheckCircle2 size={14} className="text-primary" />}
                              {opt.text}
                            </span>
                            <span className="text-xs font-semibold text-muted-foreground">
                              {opt.votes} ({pct}%)
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!loading && error && polls.length === 0 && (
          <div className="eh-panel p-12 text-center space-y-3">
            <BarChart3 size={28} className="mx-auto text-destructive" />
            <h3 className="font-heading font-semibold text-base">Failed to load polls</h3>
            <p className="text-sm text-muted-foreground">{error}</p>
            <button onClick={() => loadPolls(1, false)} className="eh-btn-outline px-4 py-2 text-xs">
              Retry
            </button>
          </div>
        )}

        {!loading && polls.length > 0 && (
          <div className="flex flex-col items-center gap-2 pt-2">
            {hasMore ? (
              <button
                onClick={() => loadPolls(page + 1, true)}
                disabled={loadingMore}
                className="eh-btn-outline px-5 py-2 text-xs"
              >
                {loadingMore ? 'Loading more...' : 'Load More Polls'}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">You have reached the end of the list.</p>
            )}
          </div>
        )}
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-bold">
              {isTeacher ? 'Create Teacher Poll' : 'Create Student-Only Poll'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreatePoll} className="space-y-4 mt-2">
            <CourseSelect value={courseId} onChange={setCourseId} />
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Question
              </label>
              <input
                type="text"
                required
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a question..."
                className="eh-input"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Options
              </label>
              {options.map((opt, idx) => (
                <div key={idx} className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={opt}
                    onChange={(e) => {
                      const next = [...options];
                      next[idx] = e.target.value;
                      setOptions(next);
                    }}
                    placeholder={`Option ${idx + 1}`}
                    className="eh-input"
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setOptions(options.filter((_, i) => i !== idx))}
                      className="p-2 text-muted-foreground hover:text-destructive"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
              {options.length < 6 && (
                <button
                  type="button"
                  onClick={() => setOptions([...options, ''])}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  + Add option
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Duration in Minutes (optional)
              </label>
              <input
                type="number"
                min={1}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                placeholder="Leave blank for no auto-close"
                className="eh-input"
              />
            </div>

            <button type="submit" disabled={creating} className="eh-btn-primary w-full py-2.5">
              {creating ? 'Creating...' : 'Publish Poll'}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
