import React, { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import AppLayout from '../components/AppLayout';
import SessionChatPanel from '../components/SessionChatPanel';
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Users,
  Plus,
  Copy,
  UserX,
  MessageSquare
} from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const FALLBACK_ICE_SERVERS = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

const RemoteVideo = ({ stream, name }) => {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream;
    }
  }, [stream]);
  return (
    <div className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-video border border-border">
      <video ref={ref} autoPlay playsInline className="w-full h-full object-cover" />
      <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/65 text-white text-xs font-medium">
        {name || 'Participant'}
      </span>
    </div>
  );
};

export default function VideoClassroom() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const isTeacherOrAdmin = user?.role === 'TEACHER' || user?.role === 'ADMIN';

  const [sessions, setSessions] = useState([]);
  const [roomTab, setRoomTab] = useState('CLASSROOM');
  const [newTitle, setNewTitle] = useState('');
  const [joinId, setJoinId] = useState('');
  const [creating, setCreating] = useState(false);

  const [activeSession, setActiveSession] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [isHost, setIsHost] = useState(false);
  const [audioOn, setAudioOn] = useState(true);
  const [videoOn, setVideoOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [showChat, setShowChat] = useState(true);

  const [remoteStreams, setRemoteStreams] = useState({});
  const localVideoRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const peersRef = useRef({});
  const activeSessionRef = useRef(null);
  const iceServersRef = useRef(FALLBACK_ICE_SERVERS);

  const loadIceServers = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/api/live-sessions/ice-servers`, { withCredentials: true });
      if (Array.isArray(res.data?.iceServers) && res.data.iceServers.length > 0) {
        iceServersRef.current = { iceServers: res.data.iceServers };
      }
    } catch (err) {
      console.warn('Using fallback STUN configuration:', err?.message || 'request failed');
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/api/live-sessions`, { withCredentials: true });
      setSessions(res.data || []);
    } catch (err) {
      console.error('Failed to load sessions:', err);
    }
  }, []);

  useEffect(() => {
    loadSessions();
    loadIceServers();
  }, [loadSessions, loadIceServers]);

  const cleanupMediaAndPeers = useCallback(() => {
    Object.values(peersRef.current).forEach((pc) => pc.close());
    peersRef.current = {};
    setRemoteStreams({});
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setScreenSharing(false);
  }, []);

  const createPeerConnection = useCallback((targetSocketId, targetName, sessionId, initiator) => {
    if (peersRef.current[targetSocketId]) return peersRef.current[targetSocketId];
    const pc = new RTCPeerConnection(iceServersRef.current);
    peersRef.current[targetSocketId] = pc;

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('send_ice_candidate', {
          session_id: sessionId,
          target_socket_id: targetSocketId,
          candidate: event.candidate
        });
      }
    };

    pc.ontrack = (event) => {
      setRemoteStreams((prev) => ({
        ...prev,
        [targetSocketId]: { stream: event.streams[0], name: targetName }
      }));
    };

    if (initiator && socket) {
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer).then(() => offer))
        .then((offer) => {
          socket.emit('send_offer', { session_id: sessionId, target_socket_id: targetSocketId, offer });
        })
        .catch((err) => console.error('Offer error:', err));
    }

    return pc;
  }, [socket]);

  useEffect(() => {
    if (!socket) return;

    const onSessionJoined = ({ session_id, participants: list, is_host }) => {
      setParticipants(list || []);
      setIsHost(!!is_host);
      (list || []).forEach((p) => {
        if (p.socket_id !== socket.id) {
          createPeerConnection(p.socket_id, p.user_name, session_id, true);
        }
      });
    };

    const onParticipantJoined = ({ socket_id, user_name, participants: list }) => {
      setParticipants(list || []);
      if (socket_id !== socket.id && activeSessionRef.current) {
        createPeerConnection(socket_id, user_name, activeSessionRef.current.session_id, false);
      }
    };

    const onParticipantLeft = ({ socket_id, participants: list }) => {
      setParticipants(list || []);
      if (peersRef.current[socket_id]) {
        peersRef.current[socket_id].close();
        delete peersRef.current[socket_id];
      }
      setRemoteStreams((prev) => {
        const next = { ...prev };
        delete next[socket_id];
        return next;
      });
    };

    const onReceiveOffer = async ({ from_socket_id, offer }) => {
      const sid = activeSessionRef.current?.session_id;
      if (!sid) return;
      const pc = createPeerConnection(from_socket_id, 'Participant', sid, false);
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit('send_answer', { session_id: sid, target_socket_id: from_socket_id, answer });
    };

    const onReceiveAnswer = async ({ from_socket_id, answer }) => {
      const pc = peersRef.current[from_socket_id];
      if (pc) await pc.setRemoteDescription(new RTCSessionDescription(answer));
    };

    const onReceiveIce = async ({ from_socket_id, candidate }) => {
      const pc = peersRef.current[from_socket_id];
      if (pc && candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
    };

    const onJoinRejected = ({ reason }) => {
      toast.error(reason || 'Unable to join session');
      cleanupMediaAndPeers();
      activeSessionRef.current = null;
      setActiveSession(null);
    };

    const onMeetingEnded = ({ message }) => {
      toast.info(message || 'Session ended by host');
      cleanupMediaAndPeers();
      activeSessionRef.current = null;
      setActiveSession(null);
      loadSessions();
    };

    const onForcedLeave = ({ reason }) => {
      toast.error(reason === 'removed_by_host' ? 'You were removed from the session' : 'Disconnected');
      cleanupMediaAndPeers();
      activeSessionRef.current = null;
      setActiveSession(null);
    };

    socket.on('session_joined', onSessionJoined);
    socket.on('participant_joined', onParticipantJoined);
    socket.on('participant_left', onParticipantLeft);
    socket.on('receive_offer', onReceiveOffer);
    socket.on('receive_answer', onReceiveAnswer);
    socket.on('receive_ice_candidate', onReceiveIce);
    socket.on('join_rejected', onJoinRejected);
    socket.on('meeting_ended', onMeetingEnded);
    socket.on('forced_leave', onForcedLeave);

    return () => {
      socket.off('session_joined', onSessionJoined);
      socket.off('participant_joined', onParticipantJoined);
      socket.off('participant_left', onParticipantLeft);
      socket.off('receive_offer', onReceiveOffer);
      socket.off('receive_answer', onReceiveAnswer);
      socket.off('receive_ice_candidate', onReceiveIce);
      socket.off('join_rejected', onJoinRejected);
      socket.off('meeting_ended', onMeetingEnded);
      socket.off('forced_leave', onForcedLeave);
    };
  }, [socket, createPeerConnection, cleanupMediaAndPeers, loadSessions]);

  const startLocalMedia = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      setAudioOn(true);
      setVideoOn(true);
    } catch {
      toast.warning('Camera/mic unavailable. Joining in listen-only mode.');
    }
  };

  const joinRoom = async (sessionObj) => {
    if (!socket) {
      toast.error('Real-time connection not ready');
      return;
    }
    await startLocalMedia();
    activeSessionRef.current = sessionObj;
    setActiveSession(sessionObj);
    socket.emit('join_video_session', {
      session_id: sessionObj.session_id,
      room_type: sessionObj.room_type
    });
  };

  const handleCreateSession = async (e) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setCreating(true);
    try {
      const roomType = isTeacherOrAdmin && roomTab === 'CLASSROOM' ? 'CLASSROOM' : 'STUDY_ROOM';
      const res = await axios.post(
        `${API_URL}/api/live-sessions`,
        { title: newTitle.trim(), room_type: roomType },
        { withCredentials: true }
      );
      setNewTitle('');
      await loadSessions();
      await joinRoom(res.data);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to create session');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinById = async (e) => {
    e.preventDefault();
    if (!joinId.trim()) return;
    const found = sessions.find((s) => s.session_id === joinId.trim());
    await joinRoom(found || { session_id: joinId.trim(), title: `Session ${joinId.trim()}`, room_type: 'STUDY_ROOM' });
  };

  const leaveRoom = () => {
    socket?.emit('leave_video_session');
    cleanupMediaAndPeers();
    activeSessionRef.current = null;
    setActiveSession(null);
    loadSessions();
  };

  const endRoomForAll = () => {
    if (!activeSession) return;
    socket?.emit('end_video_session', { session_id: activeSession.session_id });
  };

  const toggleAudio = () => {
    const next = !audioOn;
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = next; });
    setAudioOn(next);
    socket?.emit('toggle_audio', { is_audio_on: next });
  };

  const toggleVideo = () => {
    const next = !videoOn;
    localStreamRef.current?.getVideoTracks().forEach((t) => { t.enabled = next; });
    setVideoOn(next);
    socket?.emit('toggle_video', { is_video_on: next });
  };

  const toggleScreenShare = async () => {
    if (!screenSharing) {
      try {
        const scr = await navigator.mediaDevices.getDisplayMedia({ video: true });
        screenStreamRef.current = scr;
        const screenTrack = scr.getVideoTracks()[0];
        Object.values(peersRef.current).forEach((pc) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) sender.replaceTrack(screenTrack);
        });
        if (localVideoRef.current) localVideoRef.current.srcObject = scr;
        screenTrack.onended = () => stopScreenShare();
        setScreenSharing(true);
        socket?.emit('toggle_screen_share', { is_sharing_screen: true });
      } catch {
        toast.error('Screen sharing cancelled or unsupported');
      }
    } else {
      stopScreenShare();
    }
  };

  const stopScreenShare = () => {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    const camTrack = localStreamRef.current?.getVideoTracks()[0];
    if (camTrack) {
      Object.values(peersRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) sender.replaceTrack(camTrack);
      });
      if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
    }
    setScreenSharing(false);
    socket?.emit('toggle_screen_share', { is_sharing_screen: false });
  };

  const filteredSessions = sessions.filter((s) => s.room_type === roomTab);

  if (activeSession) {
    return (
      <AppLayout
        title={activeSession.title || 'Live Session'}
        subtitle={`Session ID: ${activeSession.session_id} · ${activeSession.room_type === 'CLASSROOM' ? 'Official Classroom' : 'Student Study Room'}`}
      >
        <div className="space-y-4">
          <div className="eh-panel p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="eh-badge-emerald">Live</span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(activeSession.session_id);
                  toast.success('Session ID copied');
                }}
                className="eh-btn-outline px-3 py-1.5 text-xs"
              >
                <Copy size={13} /> Copy ID: {activeSession.session_id}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={toggleAudio} className={`p-2.5 rounded-xl border ${audioOn ? 'bg-card border-border' : 'bg-destructive/10 border-destructive/30 text-destructive'}`}>
                {audioOn ? <Mic size={17} /> : <MicOff size={17} />}
              </button>
              <button onClick={toggleVideo} className={`p-2.5 rounded-xl border ${videoOn ? 'bg-card border-border' : 'bg-destructive/10 border-destructive/30 text-destructive'}`}>
                {videoOn ? <Video size={17} /> : <VideoOff size={17} />}
              </button>
              <button onClick={toggleScreenShare} className={`p-2.5 rounded-xl border ${screenSharing ? 'bg-primary text-primary-foreground border-primary' : 'bg-card border-border'}`}>
                {screenSharing ? <MonitorOff size={17} /> : <Monitor size={17} />}
              </button>
              <button onClick={() => setShowChat(!showChat)} className="eh-btn-outline px-3 py-2 text-xs">
                <MessageSquare size={15} /> Chat
              </button>
              <button onClick={leaveRoom} className="eh-btn-outline px-3.5 py-2 text-xs">
                <PhoneOff size={15} /> Leave
              </button>
              {isHost && (
                <button onClick={endRoomForAll} className="px-3.5 py-2 rounded-xl bg-destructive text-destructive-foreground text-xs font-semibold">
                  End for All
                </button>
              )}
            </div>
          </div>

          <div className="grid lg:grid-cols-12 gap-6">
            <div className={`${showChat ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-4`}>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-video border border-border">
                  <video ref={localVideoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
                  <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/65 text-white text-xs font-medium">
                    {user?.name} (You)
                  </span>
                </div>
                {Object.entries(remoteStreams).map(([sid, obj]) => (
                  <RemoteVideo key={sid} stream={obj.stream} name={obj.name} />
                ))}
              </div>

              <div className="eh-panel p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                  <Users size={14} /> Participants ({participants.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {participants.map((p) => (
                    <div key={p.socket_id} className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-muted text-xs font-medium">
                      <span>{p.user_name}</span>
                      {p.is_host && <span className="text-primary font-semibold">(Host)</span>}
                      {isHost && p.socket_id !== socket?.id && (
                        <button
                          onClick={() => socket?.emit('remove_participant', { session_id: activeSession.session_id, target_socket_id: p.socket_id })}
                          className="text-muted-foreground hover:text-destructive"
                          title="Remove participant"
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
                <SessionChatPanel sessionId={activeSession.session_id} />
              </div>
            )}
          </div>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout
      title="Live Classrooms & Study Rooms"
      subtitle="Join teacher-led official classrooms or collaborate in student peer study rooms"
    >
      <div className="space-y-6">
        <div className="eh-panel p-4 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
          <div className="flex items-center gap-2">
            {[
              { id: 'CLASSROOM', label: 'Official Classrooms' },
              { id: 'STUDY_ROOM', label: 'Student Study Rooms' }
            ].map((t) => (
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
            <button type="submit" disabled={creating} className="eh-btn-primary px-5 py-2.5 shrink-0">
              <Plus size={16} />
              {creating ? 'Starting...' : roomTab === 'CLASSROOM' ? 'Start Classroom' : 'Create Study Room'}
            </button>
          </form>
        )}

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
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
                    <span className="text-[11px] text-muted-foreground">{s.session_id}</span>
                  </div>
                  <h3 className="font-heading font-bold text-base">{s.title}</h3>
                  <p className="text-xs text-muted-foreground">Host: {s.host_name} ({s.host_role})</p>
                </div>
                <button onClick={() => joinRoom(s)} className="eh-btn-primary w-full py-2 text-xs">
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
