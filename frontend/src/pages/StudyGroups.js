import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { ArrowRight, Plus, Ticket, Users, Video } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import { SUBJECTS } from '../lib/subjects';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const LABEL = 'block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5';

export default function StudyGroups() {
  const { user } = useAuth();
  const isStudent = user?.role === 'STUDENT';
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [groups, setGroups] = useState(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState({ name: '', subject: 'General', description: '' });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const handledInvite = useRef(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setGroups((await axios.get(`${API_URL}/api/study-groups`, { withCredentials: true })).data);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const join = useCallback(async (value) => {
    setBusy(true);
    try {
      const res = await axios.post(`${API_URL}/api/study-groups/join`, { invite_code: value.trim() }, { withCredentials: true });
      toast.success(`Welcome to ${res.data.name}`);
      navigate(`/groups/${res.data.group_id}`, { replace: true });
    } catch (err) {
      const { error, details } = err.response?.data || {};
      toast.error(details?.[0]?.replace(/^\w+: /, '') || error || 'Could not join the group');
    } finally {
      setBusy(false);
    }
  }, [navigate]);

  // Opened from an invite link: /groups?join=CODE
  useEffect(() => {
    const invite = params.get('join');
    if (!invite || handledInvite.current) return;
    handledInvite.current = true;
    setParams({}, { replace: true });
    if (isStudent) join(invite);
    else toast.info('Study groups are for student accounts.');
  }, [params, setParams, join, isStudent]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await axios.post(`${API_URL}/api/study-groups`, form, { withCredentials: true });
      toast.success('Group created. Now invite your friends.');
      navigate(`/groups/${res.data.group_id}`);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not create the group');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout title="Group Study" subtitle="Study together online, wherever each of you lives">
      <div className="space-y-6">
        {isStudent && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
            <form onSubmit={create} className="lg:col-span-3 eh-panel p-6 space-y-4">
              <h2 className="eh-section-title flex items-center gap-2"><Plus size={17} className="text-primary" /> Start a group</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="group-name" className={LABEL}>Group name</label>
                  <input id="group-name" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Physics finals" className="eh-input" />
                </div>
                <div>
                  <label htmlFor="group-subject" className={LABEL}>Subject</label>
                  <select id="group-subject" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} className="eh-input">
                    {SUBJECTS.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="group-goal" className={LABEL}>Goal (optional)</label>
                <input id="group-goal" maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What do you want to finish together?" className="eh-input" />
              </div>
              <button type="submit" disabled={busy} className="eh-btn-primary px-5 py-2.5">Create group</button>
            </form>

            <form onSubmit={(e) => { e.preventDefault(); join(code); }} className="lg:col-span-2 eh-panel p-6 space-y-4 h-fit">
              <h2 className="eh-section-title flex items-center gap-2"><Ticket size={17} className="text-primary" /> Join with a code</h2>
              <p className="text-sm text-muted-foreground">Ask a friend for their group's 8-character invite code, or open the link they sent you.</p>
              <div className="flex gap-2">
                <input
                  required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} autoComplete="off"
                  aria-label="Invite code" placeholder="AB3DEF7H" className="eh-input flex-1 min-w-0 tracking-widest"
                />
                <button type="submit" disabled={busy} className="eh-btn-outline px-4 py-2 shrink-0">Join</button>
              </div>
            </form>
          </div>
        )}

        <section className="space-y-4">
          <h2 className="eh-section-title">My groups</h2>
          {failed ? (
            <div className="eh-panel p-10 text-center space-y-3">
              <p className="text-sm text-muted-foreground">Your groups could not be loaded.</p>
              <button onClick={load} className="eh-btn-outline px-4 py-2 text-xs">Try again</button>
            </div>
          ) : !groups ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">{[1, 2, 3].map((i) => <div key={i} className="eh-panel h-40 animate-pulse bg-muted/40" />)}</div>
          ) : groups.length === 0 ? (
            <div className="eh-panel p-10 text-center space-y-2">
              <Users size={28} className="mx-auto text-muted-foreground" />
              <p className="text-sm text-muted-foreground">{isStudent ? 'You are not in a group yet. Start one, then send the invite link to your friends.' : 'You are not in any study group.'}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {groups.map((g) => (
                <Link key={g.group_id} to={`/groups/${g.group_id}`} data-testid="group-card" className="eh-panel p-5 flex flex-col justify-between gap-4 hover:border-foreground/30 transition-colors">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="eh-badge-slate">{g.subject}</span>
                      {g.in_call > 0 && <span className="eh-badge-emerald"><Video size={11} /> {g.in_call} in call</span>}
                    </div>
                    <h3 className="font-heading font-bold text-base break-words">{g.name}</h3>
                    {g.description && <p className="text-sm text-muted-foreground line-clamp-2">{g.description}</p>}
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground pt-3 border-t border-border">
                    <span className="flex items-center gap-1.5"><Users size={13} /> {g.members.length} of {g.max_members} members</span>
                    <span className="text-primary font-semibold flex items-center gap-1">Open <ArrowRight size={12} /></span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </AppLayout>
  );
}
