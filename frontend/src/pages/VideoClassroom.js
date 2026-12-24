import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { useVideoRoom } from '../hooks/useVideoRoom';
import AppLayout from '../components/AppLayout';
import CourseSelect from '../components/CourseSelect';
import SessionChatPanel from '../components/SessionChatPanel';
import {
  Video, VideoOff, Mic, MicOff, Monitor, MonitorOff, PhoneOff, Users, Plus, Copy, UserX, MessageSquare
} from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;

const CONNECTION_LABEL = { new: 'Connecting', connecting: 'Connecting', disconnected: 'Reconnecting', failed: 'Could not connect' };

const VideoTile = ({ stream, name, muted = false, videoOn, audioOn, sharing, state, mirrored }) => {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream || null;
  }, [stream]);
  const showVideo = Boolean(stream) && (videoOn || sharing);
  const label = CONNECTION_LABEL[state];

  return (
    <div className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-video border border-border" data-testid="video-tile">
      <video
        ref={ref} autoPlay playsInline muted={muted}
        className={`w-full h-full ${sharing ? 'object-contain' : 'object-cover'} ${showVideo ? '' : 'invisible'} ${mirrored && !sharing ? '-scale-x-100' : ''}`}
      />
      {!showVideo && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="w-16 h-16 rounded-full bg-slate-700 text-white text-xl font-semibold flex items-center justify-center">
            {(name || '?').trim().charAt(0).toUpperCase()}
          </span>
        </div>
      )}
      <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/65 text-white text-xs font-medium flex items-center gap-1.5">
        {!audioOn && <MicOff size={12} aria-label="Muted" />}
        {name}
      </span>
      {label && <span className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-black/65 text-white text-xs">{label}</span>}
    </div>
  );
};

const ControlButton = ({ on, onClick, label, OnIcon, OffIcon, activeClass = 'bg-card border-border', idleClass }) => (
  <button
    onClick={onClick} aria-label={label} title={label} aria-pressed={on}
    className={`p-2.5 rounded-xl border ${on ? activeClass : idleClass}`}
  >
    {on ? <OnIcon size={17} /> : <OffIcon size={17} />}
  </button>
);
const OFF = 'bg-destructive/10 border-destructive/30 text-destructive';

export default function VideoClassroom() {
  const { user } = useAuth();
  const isTeacherOrAdmin = user?.role === 'TEACHER' || user?.role === 'ADMIN';

  const [sessions, setSessions] = useState([]);
  const isTeacher = user?.role === 'TEACHER';
  const { connected } = useSocket();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [courseId, setCourseId] = useState('');
  const [roomTab, setRoomTab] = useState('CLASSROOM');
  const [newTitle, setNewTitle] = useState('');
  const [joinId, setJoinId] = useState('');
  const [creating, setCreating] = useState(false);
  const [showChat, setShowChat] = useState(true);

  const loadSessions = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/api/live-sessions`, { withCredentials: true });
      setSessions(res.data || []);
    } catch (err) {
      toast.error('Failed to load live sessions');
    }
  }, []);
  useEffect(() => { loadSessions(); }, [loadSessions]);

  // Set when we came from a study group's page, so leaving the call goes back there.
  const groupRef = useRef(null);
  const room = useVideoRoom({
    onClosed: () => {
      if (groupRef.current) navigate(`/groups/${groupRef.current}`);
      else loadSessions();
    }
  });

  // Opened with ?session=... : join as soon as the live connection is up.
  const joining = useRef(null);
  const wanted = params.get('session');
  const { join } = room;
  useEffect(() => {
    if (!wanted || !connected || joining.current === wanted) return;
    if (room.session) {
      toast.info('Leave your current call first.');
      setParams({}, { replace: true });
      return;
    }
    joining.current = wanted; // React runs effects twice in development
    groupRef.current = params.get('group');
    setParams({}, { replace: true });
    axios.get(`${API_URL}/api/live-sessions`, { withCredentials: true })
      .then((res) => res.data.find((s) => s.session_id === wanted))
      .catch(() => null)
      .then((found) => join(found || { session_id: wanted, title: 'Live Session' }));
  }, [wanted, connected]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCreateSession = async (e) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setCreating(true);
    try {
      const roomType = isTeacherOrAdmin && roomTab === 'CLASSROOM' ? 'CLASSROOM' : 'STUDY_ROOM';
      const res = await axios.post(`${API_URL}/api/live-sessions`, { title: newTitle.trim(), room_type: roomType, course_id: courseId || undefined }, { withCredentials: true });
      setNewTitle('');
      await room.join(res.data);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to create session');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinById = async (e) => {
    e.preventDefault();
    const id = joinId.trim();
    if (!id) return;
    await room.join(sessions.find((s) => s.session_id === id) || { session_id: id, title: 'Live Session' });
  };

  const filteredSessions = sessions.filter((s) => s.room_type === roomTab);

  if (room.session) {
    const isHost = room.hostUserId === user?.user_id;
    const others = room.participants.filter((p) => p.socket_id !== room.selfSocketId);
    return (
      <AppLayout title={room.session.title || 'Live Session'} subtitle={`Session ID: ${room.session.session_id}`}>
        <div className="space-y-4">
          <div className="eh-panel p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="eh-badge-emerald">Live</span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(room.session.session_id);
                  toast.success('Session ID copied');
                }}
                className="eh-btn-outline px-3 py-1.5 text-xs"
              >
                <Copy size={13} /> Copy session ID
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ControlButton on={room.audioOn} onClick={room.toggleAudio} label={room.audioOn ? 'Mute microphone' : 'Unmute microphone'} OnIcon={Mic} OffIcon={MicOff} idleClass={OFF} />
              <ControlButton on={room.videoOn} onClick={room.toggleVideo} label={room.videoOn ? 'Turn camera off' : 'Turn camera on'} OnIcon={Video} OffIcon={VideoOff} idleClass={OFF} />
              <ControlButton on={Boolean(room.screenStream)} onClick={room.toggleScreenShare} label={room.screenStream ? 'Stop sharing' : 'Share screen'} OnIcon={MonitorOff} OffIcon={Monitor} activeClass="bg-primary text-primary-foreground border-primary" idleClass="bg-card border-border" />
              <button onClick={() => setShowChat(!showChat)} className="eh-btn-outline px-3 py-2 text-xs" aria-pressed={showChat}>
                <MessageSquare size={15} /> Chat
              </button>
              <button onClick={room.leave} className="eh-btn-outline px-3.5 py-2 text-xs">
                <PhoneOff size={15} /> Leave
              </button>
              {isHost && (
                <button onClick={room.endForAll} className="px-3.5 py-2 rounded-xl bg-destructive text-destructive-foreground text-xs font-semibold">
                  End for All
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className={`${showChat ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-4`}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <VideoTile
                  stream={room.screenStream || room.localStream} name={`${user?.name} (You)`} muted mirrored
                  videoOn={room.videoOn} audioOn={room.audioOn} sharing={Boolean(room.screenStream)}
                />
                {others.map((p) => (
                  <VideoTile
                    key={p.socket_id} name={p.user_name} stream={room.remotes[p.socket_id]?.stream} state={room.remotes[p.socket_id]?.state || 'connecting'}
                    videoOn={p.is_video_on} audioOn={p.is_audio_on} sharing={p.is_sharing_screen}
                  />
                ))}
              </div>

              <div className="eh-panel p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                  <Users size={14} /> Participants ({room.participants.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {room.participants.map((p) => (
                    <div key={p.socket_id} className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-muted text-xs font-medium">
                      <span>{p.user_name}</span>
                      {p.user_id === room.hostUserId && <span className="text-primary font-semibold">(Host)</span>}
                      {isHost && p.socket_id !== room.selfSocketId && (
                        <button
                          onClick={() => room.removeParticipant(p.socket_id)}
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`Remove ${p.user_name}`} title="Remove participant"
                        >
                          <UserX size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {showChat && (
              <div className="lg:col-span-4 h-[520px]">
                <SessionChatPanel sessionId={room.session.session_id} onClose={() => setShowChat(false)} />
              </div>
            )}
          </div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout
      title={isTeacher ? 'Live Classrooms' : 'Live Classrooms & Study Rooms'}
      subtitle={isTeacher ? 'Teach live in your own courses' : 'Join teacher-led classrooms or study together in a student room'}
    >
      <div className="space-y-6">
        <div className="eh-panel p-4 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
          <div className="flex items-center gap-2">
            {[
              { id: 'CLASSROOM', label: 'Official Classrooms' },
              { id: 'STUDY_ROOM', label: 'Student Study Rooms' }
            ].filter((t) => !isTeacher || t.id === 'CLASSROOM').map((t) => (
              <button
                key={t.id}
                onClick={() => setRoomTab(t.id)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  roomTab === t.id
                    ? 'bg-foreground text-background'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleJoinById} className="flex gap-2">
            <input
              type="text"
              value={joinId}
              onChange={(e) => setJoinId(e.target.value)}
              placeholder="Enter Session ID to join..."
              className="eh-input sm:w-56"
            />
            <button type="submit" className="eh-btn-outline px-4 py-2 shrink-0">Join</button>
          </form>
        </div>

        {(isTeacherOrAdmin || roomTab === 'STUDY_ROOM') && (
          <form onSubmit={handleCreateSession} className="eh-panel p-5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={roomTab === 'CLASSROOM' ? 'New classroom title (e.g. Algorithms Lecture 4)...' : 'New study room title (e.g. Exam Prep Group)...'}
              className="eh-input flex-1"
            />
            <CourseSelect value={courseId} onChange={setCourseId} className="eh-input sm:w-60" />
            <button type="submit" disabled={creating} className="eh-btn-primary px-5 py-2.5 shrink-0">
              <Plus size={16} />
              {creating ? 'Starting...' : roomTab === 'CLASSROOM' ? 'Start Classroom' : 'Create Study Room'}
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredSessions.length === 0 ? (
            <div className="sm:col-span-2 lg:col-span-3 eh-panel p-12 text-center space-y-2">
              <Video size={28} className="mx-auto text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                No active {roomTab === 'CLASSROOM' ? 'official classrooms' : 'student study rooms'} right now.
              </p>
            </div>
          ) : (
            filteredSessions.map((s) => (
              <div key={s.session_id} className="eh-panel p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="eh-badge-emerald">{s.status}</span>
                    {s.group_name && <span className="eh-badge-slate truncate">{s.group_name}</span>}
                    <span className="text-[11px] text-muted-foreground truncate">{s.session_id}</span>
                  </div>
                  <h3 className="font-heading font-bold text-base">{s.title}</h3>
                  <p className="text-xs text-muted-foreground">Host: {s.host_name} ({s.host_role})</p>
                </div>
                <button onClick={() => room.join(s)} className="eh-btn-primary w-full py-2 text-xs">
                  Join Session
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </AppLayout>
  );
}
