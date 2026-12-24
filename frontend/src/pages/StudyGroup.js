import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import { ArrowLeft, CalendarPlus, Copy, Crown, FileText, LogOut, PenTool, RefreshCw, Trash2, UserX, Video } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import AppLayout from '../components/AppLayout';
import SessionChatPanel from '../components/SessionChatPanel';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const auth = { withCredentials: true };
const when = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
/** Now, in the format a datetime-local input expects (local time). */
const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const Panel = ({ icon: Icon, title, action, children }) => (
  <section className="eh-panel p-5 space-y-3">
    <div className="flex items-center justify-between gap-2">
      <h2 className="eh-section-title flex items-center gap-2"><Icon size={16} className="text-primary" /> {title}</h2>
      {action}
    </div>
    {children}
  </section>
);

export default function StudyGroup() {
  const { group_id } = useParams();
  const { user } = useAuth();
  const { socket } = useSocket();
  const navigate = useNavigate();
  const [group, setGroup] = useState(null);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState({ title: '', at: '' });
  const [boardName, setBoardName] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `${API_URL}/api/study-groups/${group_id}`;

  const load = useCallback(async () => {
    try {
      setGroup((await axios.get(url, auth)).data);
      setError('');
    } catch (err) {
      setError(err.response?.status === 404 ? 'This group does not exist, or you are no longer a member.' : 'The group could not be loaded.');
    }
  }, [url]);
  useEffect(() => { setGroup(null); load(); }, [load]);

  // The chat panel subscribes to this group's room, so these arrive while the page is open.
  useEffect(() => {
    if (!socket) return undefined;
    const onUpdate = (e) => { if (e.group_id === group_id) load(); };
    socket.on('group_updated', onUpdate);
    socket.on('connect', load);
    return () => {
      socket.off('group_updated', onUpdate);
      socket.off('connect', load);
    };
  }, [socket, group_id, load]);

  const act = async (fn, failure) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error(err.response?.data?.error || failure);
    } finally {
      setBusy(false);
    }
  };
  const openCall = (session) => navigate(`/video-classroom?session=${session.session_id}&group=${group_id}`);
  const startCall = () => act(async () => openCall((await axios.post(`${url}/call`, {}, auth)).data), 'Could not start the call');
  const planSession = (e) => {
    e.preventDefault();
    act(async () => {
      await axios.post(`${API_URL}/api/live-sessions`, { title: plan.title, group_id, scheduled_for: new Date(plan.at).toISOString() }, auth);
      setPlan({ title: '', at: '' });
      toast.success('Study session planned');
      await load();
    }, 'Could not plan the session');
  };
  const cancelSession = (s) => act(async () => { await axios.patch(`${API_URL}/api/live-sessions/${s.session_id}/end`, {}, auth); await load(); }, 'Could not cancel the session');
  const createBoard = (e) => {
    e.preventDefault();
    act(async () => {
      const res = await axios.post(`${API_URL}/api/whiteboard`, { name: boardName, group_id }, auth);
      navigate(`/whiteboard?board=${res.data.session_id}`);
    }, 'Could not create the whiteboard');
  };
  const copy = async (text, message) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(message);
    } catch {
      toast.info(text); // clipboard blocked: show it so it can be copied by hand
    }
  };
  const newCode = () => {
    if (!window.confirm('Create a new invite code? The old code and link stop working.')) return;
    act(async () => { await axios.post(`${url}/invite-code`, {}, auth); await load(); }, 'Could not change the code');
  };
  const removeMember = (m) => {
    if (!window.confirm(`Remove ${m.user_name} from this group?`)) return;
    act(async () => { await axios.delete(`${url}/members/${m.user_id}`, auth); await load(); }, 'Could not remove this member');
  };
  const leave = () => {
    if (!window.confirm('Leave this group? You will need a new invite to come back.')) return;
    act(async () => { await axios.post(`${url}/leave`, {}, auth); navigate('/groups'); }, 'Could not leave the group');
  };
  const removeGroup = () => {
    if (!window.confirm(`Delete "${group.name}" for everyone? Its chat and whiteboards are deleted. Notes go back to the people who wrote them.`)) return;
    act(async () => { await axios.delete(url, auth); toast.success('Group deleted'); navigate('/groups'); }, 'Could not delete the group');
  };

  if (!group) {
    return (
      <AppLayout title="Group Study">
        {error ? (
          <div className="eh-panel p-12 text-center space-y-3">
            <p className="text-sm text-muted-foreground">{error}</p>
            <Link to="/groups" className="eh-btn-outline px-4 py-2 inline-flex">Back to my groups</Link>
          </div>
        ) : <div className="eh-panel h-64 animate-pulse bg-muted/40" />}
      </AppLayout>
    );
  }

  const isOwner = group.creator_id === user?.user_id;
  const inCall = group.call?.in_call || 0;

  return (
    <AppLayout title={group.name} subtitle={group.description || `${group.subject} study group`}>
      <div className="space-y-6">
        <Link to="/groups" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={15} /> My groups</Link>
        {error && <p className="eh-panel p-3 text-sm" role="alert">{error}</p>}

        <div className="eh-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="font-heading font-bold text-lg">{inCall ? `${inCall} ${inCall === 1 ? 'person is' : 'people are'} studying right now` : 'Ready to study together?'}</p>
            <p className="text-sm text-muted-foreground">Video, voice, screen sharing and chat for all {group.max_members} members.</p>
          </div>
          <button onClick={startCall} disabled={busy} className="eh-btn-primary px-5 py-2.5 shrink-0"><Video size={16} /> {inCall ? 'Join the call' : 'Start group call'}</button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6 min-w-0">
            <Panel icon={CalendarPlus} title="Planned sessions">
              {group.planned.length === 0 && <p className="text-sm text-muted-foreground">Nothing planned. Pick a time that works for everyone.</p>}
              <ul className="space-y-2">
                {group.planned.map((s) => (
                  <li key={s.session_id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-muted/50">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{s.title}</p>
                      <p className="text-xs text-muted-foreground">{when(s.scheduled_for)} · by {s.host_name}{s.in_call ? ` · ${s.in_call} inside` : ''}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button onClick={() => openCall(s)} className="eh-btn-outline px-3 py-1.5 text-xs">Join</button>
                      {s.host_id === user?.user_id && (
                        <button onClick={() => cancelSession(s)} className="p-2 rounded-lg text-muted-foreground hover:text-destructive" aria-label={`Cancel ${s.title}`} title="Cancel"><Trash2 size={14} /></button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <form onSubmit={planSession} className="flex flex-col sm:flex-row gap-2">
                <input required maxLength={200} value={plan.title} onChange={(e) => setPlan({ ...plan, title: e.target.value })} placeholder="What will you study?" aria-label="Session title" className="eh-input flex-1 min-w-0" />
                <input required type="datetime-local" min={localNow()} value={plan.at} onChange={(e) => setPlan({ ...plan, at: e.target.value })} aria-label="Date and time" className="eh-input sm:w-52" />
                <button type="submit" disabled={busy} className="eh-btn-outline px-4 py-2 shrink-0">Plan</button>
              </form>
            </Panel>

            <Panel icon={PenTool} title="Whiteboards">
              <ul className="space-y-2">
                {group.whiteboards.map((b) => (
                  <li key={b.session_id}>
                    <Link to={`/whiteboard?board=${b.session_id}`} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-muted/50 hover:bg-muted">
                      <span className="text-sm font-semibold truncate">{b.name}</span>
                      <span className="text-xs text-muted-foreground shrink-0">by {b.creator_name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <form onSubmit={createBoard} className="flex gap-2">
                <input required maxLength={200} value={boardName} onChange={(e) => setBoardName(e.target.value)} placeholder="New whiteboard name" aria-label="Whiteboard name" className="eh-input flex-1 min-w-0" />
                <button type="submit" disabled={busy} className="eh-btn-outline px-4 py-2 shrink-0">Create</button>
              </form>
            </Panel>

            <Panel icon={FileText} title="Shared notes" action={<Link to={`/notes?group=${group_id}`} className="text-xs font-semibold text-primary hover:underline">Open notes</Link>}>
              {group.notes.length === 0 && <p className="text-sm text-muted-foreground">No notes yet. Every member can read and edit notes added here.</p>}
              <ul className="space-y-2">
                {group.notes.map((n) => (
                  <li key={n.note_id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-muted/50">
                    <span className="text-sm font-semibold truncate">{n.title}</span>
                    <span className="text-xs text-muted-foreground shrink-0">by {n.user_name}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <div className="lg:col-span-5 space-y-6 min-w-0">
            <div className="h-[440px]"><SessionChatPanel sessionId={group_id} title="Group chat" /></div>

            <section className="eh-panel p-5 space-y-3">
              <h2 className="eh-section-title">Members ({group.members.length} of {group.max_members})</h2>
              <ul className="space-y-1.5" data-testid="group-members">
                {group.members.map((m) => (
                  <li key={m.user_id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="truncate">{m.user_name}{m.user_id === user?.user_id ? ' (you)' : ''}</span>
                      {m.user_id === group.creator_id && <Crown size={13} className="text-amber-500 shrink-0" aria-label="Group owner" />}
                    </span>
                    {isOwner && m.user_id !== user?.user_id && (
                      <button onClick={() => removeMember(m)} className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive" aria-label={`Remove ${m.user_name}`} title="Remove"><UserX size={14} /></button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="pt-3 border-t border-border space-y-2">
                <p className="text-xs text-muted-foreground">Invite code: <strong className="text-foreground tracking-widest" data-testid="invite-code">{group.invite_code}</strong></p>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => copy(`${window.location.origin}/groups?join=${group.invite_code}`, 'Invite link copied. Send it to your friends.')} className="eh-btn-primary px-3 py-1.5 text-xs"><Copy size={13} /> Copy invite link</button>
                  {isOwner && <button onClick={newCode} disabled={busy} className="eh-btn-outline px-3 py-1.5 text-xs"><RefreshCw size={13} /> New code</button>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-3 border-t border-border">
                <button onClick={leave} disabled={busy} className="eh-btn-outline px-3 py-1.5 text-xs"><LogOut size={13} /> Leave group</button>
                {isOwner && <button onClick={removeGroup} disabled={busy} className="eh-btn-outline px-3 py-1.5 text-xs text-destructive"><Trash2 size={13} /> Delete group</button>}
              </div>
            </section>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
