import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { useSocket } from '../contexts/SocketContext';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const FALLBACK_ICE = [{ urls: 'stun:stun.l.google.com:19302' }];

// Mesh: my camera is uploaded once per other person, so the upload budget is shared.
const UPLOAD_BUDGET_BPS = 1_500_000;
const MAX_PER_PEER_BPS = 1_200_000;
const MIN_PER_PEER_BPS = 150_000;
const DISCONNECT_GRACE_MS = 4000;
const MAX_ICE_RESTARTS = 3;

const CAMERA = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } };

const mediaErrorMessage = (err) => {
  if (err?.name === 'NotAllowedError') return 'Camera and microphone are blocked. Allow them in your browser settings to be seen and heard.';
  if (err?.name === 'NotFoundError') return 'No camera or microphone found. You joined in listen-only mode.';
  if (err?.name === 'NotReadableError') return 'Your camera or microphone is being used by another app. You joined in listen-only mode.';
  return 'Camera and microphone are unavailable. You joined in listen-only mode.';
};

/** Best media we can get: both, else audio only, else video only, else nothing. */
const openMedia = async () => {
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, error: new Error('unsupported') };
  let error = null;
  for (const constraints of [{ video: CAMERA, audio: true }, { audio: true }, { video: CAMERA }]) {
    try {
      return { stream: await navigator.mediaDevices.getUserMedia(constraints), error };
    } catch (err) {
      error = error || err;
      if (err.name === 'NotAllowedError') break; // they said no: do not prompt again
    }
  }
  return { stream: null, error };
};

/**
 * One video room: membership, local media, and one RTCPeerConnection per other
 * participant. The newcomer always sends the offer, so two sides never offer to
 * each other at the same time.
 */
export const useVideoRoom = ({ onClosed }) => {
  const { socket } = useSocket();
  const [session, setSession] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [hostUserId, setHostUserId] = useState(null);
  const [remotes, setRemotes] = useState({}); // socketId -> { stream, state }
  const [localStream, setLocalStream] = useState(null);
  const [screenStream, setScreenStream] = useState(null);
  const [audioOn, setAudioOn] = useState(true);
  const [videoOn, setVideoOn] = useState(true);

  const peers = useRef(new Map()); // socketId -> { pc, stream, pending, initiator, restarts, timer }
  const sessionRef = useRef(null);
  const localRef = useRef(null);
  const screenRef = useRef(null);
  const iceRef = useRef(FALLBACK_ICE);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  // ---- Peers ---------------------------------------------------------------

  const closePeer = useCallback((id) => {
    const peer = peers.current.get(id);
    if (!peer) return;
    clearTimeout(peer.timer);
    peers.current.delete(id);
    peer.pc.onicecandidate = null;
    peer.pc.ontrack = null;
    peer.pc.onconnectionstatechange = null;
    peer.pc.close();
    setRemotes((prev) => {
      const { [id]: _gone, ...rest } = prev;
      return rest;
    });
  }, []);

  const tuneBitrate = useCallback(() => {
    const count = Math.max(peers.current.size, 1);
    const maxBitrate = Math.min(MAX_PER_PEER_BPS, Math.max(MIN_PER_PEER_BPS, Math.floor(UPLOAD_BUDGET_BPS / count)));
    for (const { pc } of peers.current.values()) {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind !== 'video') continue;
        const params = sender.getParameters();
        if (!params.encodings?.length) continue;
        params.encodings[0].maxBitrate = maxBitrate;
        sender.setParameters(params).catch(() => {});
      }
    }
  }, []);

  const currentTrack = (kind) => {
    if (kind === 'video' && screenRef.current) return screenRef.current.getVideoTracks()[0] || null;
    return localRef.current?.getTracks().find((t) => t.kind === kind) || null;
  };

  const makeOffer = useCallback(async (id, options) => {
    const peer = peers.current.get(id);
    if (!peer || !sessionRef.current) return;
    const offer = await peer.pc.createOffer(options);
    await peer.pc.setLocalDescription(offer);
    socket.emit('send_offer', { session_id: sessionRef.current.session_id, target_socket_id: id, offer });
  }, [socket]);

  const createPeer = useCallback((id, initiator) => {
    closePeer(id);
    const pc = new RTCPeerConnection({ iceServers: iceRef.current });
    const peer = { pc, stream: new MediaStream(), pending: [], initiator, restarts: 0, timer: null };
    peers.current.set(id, peer);

    // Always negotiate both directions, even without a camera. A listen-only user
    // still receives, and can start screen sharing later without renegotiating.
    if (initiator) {
      for (const kind of ['audio', 'video']) pc.addTransceiver(currentTrack(kind) || kind, { direction: 'sendrecv' });
    }

    pc.onicecandidate = ({ candidate }) => {
      if (candidate && sessionRef.current) {
        socket.emit('send_ice_candidate', { session_id: sessionRef.current.session_id, target_socket_id: id, candidate });
      }
    };
    pc.ontrack = ({ track }) => {
      peer.stream.addTrack(track);
      setRemotes((prev) => ({ ...prev, [id]: { stream: peer.stream, state: pc.connectionState } }));
    };

    const restart = () => {
      if (!peers.current.has(id) || pc.connectionState === 'connected') return;
      if (peer.restarts >= MAX_ICE_RESTARTS) {
        setRemotes((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], state: 'failed' } } : prev));
        return;
      }
      peer.restarts += 1;
      // Only the original offerer restarts, which keeps one initiator per pair.
      if (peer.initiator) makeOffer(id, { iceRestart: true }).catch((err) => console.error('ICE restart failed:', err));
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      setRemotes((prev) => ({ ...prev, [id]: { stream: peer.stream, state } }));
      clearTimeout(peer.timer);
      if (state === 'connected') {
        peer.restarts = 0;
        tuneBitrate();
      } else if (state === 'disconnected') {
        peer.timer = setTimeout(restart, DISCONNECT_GRACE_MS); // often recovers by itself
      } else if (state === 'failed') {
        restart();
      }
    };
    return peer;
  }, [socket, closePeer, makeOffer, tuneBitrate]);

  const closeAllPeers = useCallback(() => {
    [...peers.current.keys()].forEach(closePeer);
  }, [closePeer]);

  // ---- Local media ---------------------------------------------------------

  const stopMedia = useCallback(() => {
    localRef.current?.getTracks().forEach((t) => t.stop());
    screenRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;
    screenRef.current = null;
    setLocalStream(null);
    setScreenStream(null);
  }, []);

  const teardown = useCallback(() => {
    closeAllPeers();
    stopMedia();
    sessionRef.current = null;
    setSession(null);
    setParticipants([]);
  }, [closeAllPeers, stopMedia]);

  const replaceVideoTrack = async (track) => {
    await Promise.all([...peers.current.values()].map(({ pc }) => {
      const video = pc.getTransceivers().find((t) => t.receiver.track.kind === 'video');
      return video?.sender.replaceTrack(track);
    }));
    tuneBitrate();
  };

  // ---- Signalling ----------------------------------------------------------

  useEffect(() => {
    if (!socket) return undefined;

    const flushPending = async (peer) => {
      const queued = peer.pending;
      peer.pending = [];
      for (const c of queued) await peer.pc.addIceCandidate(c).catch((err) => console.warn('ICE candidate rejected:', err.message));
    };

    const handlers = {
      session_joined: ({ participants: list, host_user_id }) => {
        setParticipants(list);
        setHostUserId(host_user_id);
        // The server assumes camera and mic are on; correct it if they are not.
        const enabled = (kind) => Boolean(localRef.current?.getTracks().find((t) => t.kind === kind)?.enabled);
        if (!enabled('audio')) socket.emit('toggle_audio', { is_audio_on: false });
        if (!enabled('video')) socket.emit('toggle_video', { is_video_on: false });
        if (screenRef.current) socket.emit('toggle_screen_share', { is_sharing_screen: true });
        list.filter((p) => p.socket_id !== socket.id).forEach((p) => {
          createPeer(p.socket_id, true);
          makeOffer(p.socket_id).catch((err) => console.error('Offer failed:', err));
        });
      },
      participant_joined: ({ participants: list }) => {
        setParticipants(list); // the newcomer will send us an offer
      },
      participant_left: ({ socket_id, participants: list }) => {
        setParticipants(list);
        closePeer(socket_id);
        tuneBitrate();
      },
      host_changed: ({ host_user_id }) => setHostUserId(host_user_id),

      receive_offer: async ({ from_socket_id, offer }) => {
        if (!sessionRef.current) return;
        // An offer for a peer we already have is an ICE restart on that connection.
        const peer = peers.current.get(from_socket_id) || createPeer(from_socket_id, false);
        await peer.pc.setRemoteDescription(offer);
        for (const t of peer.pc.getTransceivers()) {
          t.direction = 'sendrecv';
          await t.sender.replaceTrack(currentTrack(t.receiver.track.kind));
        }
        await flushPending(peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        socket.emit('send_answer', { session_id: sessionRef.current.session_id, target_socket_id: from_socket_id, answer });
      },
      receive_answer: async ({ from_socket_id, answer }) => {
        const peer = peers.current.get(from_socket_id);
        if (peer?.pc.signalingState !== 'have-local-offer') return;
        await peer.pc.setRemoteDescription(answer);
        await flushPending(peer);
      },
      receive_ice_candidate: async ({ from_socket_id, candidate }) => {
        const peer = peers.current.get(from_socket_id);
        if (!peer) return;
        // Candidates can overtake the offer/answer they belong to. Adding one
        // before the remote description is an error, so hold it until then.
        if (!peer.pc.remoteDescription) peer.pending.push(candidate);
        else await peer.pc.addIceCandidate(candidate).catch((err) => console.warn('ICE candidate rejected:', err.message));
      },

      join_rejected: ({ reason }) => { toast.error(reason || 'Unable to join session'); teardown(); onClosedRef.current?.(); },
      meeting_ended: ({ message }) => { toast.info(message || 'Session ended by host'); teardown(); onClosedRef.current?.(); },
      forced_leave: ({ reason }) => {
        toast.error(reason === 'joined_elsewhere' ? 'You joined this session from another tab or device.' : 'You were removed from the session.');
        teardown();
        onClosedRef.current?.();
      },
      action_rejected: ({ reason }) => toast.error(reason),

      // A reconnected socket has a new id, so existing peers can no longer be
      // signalled. Rejoin and rebuild them; the camera stays on.
      connect: () => {
        if (!sessionRef.current) return;
        closeAllPeers();
        socket.emit('join_video_session', { session_id: sessionRef.current.session_id });
      }
    };
    const patch = (field) => (msg) => setParticipants((prev) => prev.map((p) => (p.socket_id === msg.socket_id ? { ...p, [field]: msg[field] } : p)));
    handlers.participant_audio_toggled = patch('is_audio_on');
    handlers.participant_video_toggled = patch('is_video_on');
    handlers.participant_screen_share_toggled = patch('is_sharing_screen');

    const bound = Object.entries(handlers).map(([event, fn]) => {
      const safe = async (data) => {
        try { await fn(data ?? {}); } catch (err) { console.error(`${event} failed:`, err); }
      };
      socket.on(event, safe);
      return [event, safe];
    });
    return () => bound.forEach(([event, fn]) => socket.off(event, fn));
  }, [socket, createPeer, makeOffer, closePeer, closeAllPeers, teardown, tuneBitrate]);

  // Leaving the page must turn the camera off and tell the others.
  useEffect(() => () => {
    if (sessionRef.current) socket?.emit('leave_video_session');
    peers.current.forEach(({ pc, timer }) => { clearTimeout(timer); pc.close(); });
    peers.current.clear();
    localRef.current?.getTracks().forEach((t) => t.stop());
    screenRef.current?.getTracks().forEach((t) => t.stop());
    sessionRef.current = null;
  }, [socket]);

  // ---- Actions -------------------------------------------------------------

  const join = async (target) => {
    if (!socket?.connected) {
      toast.error('Not connected yet. Please try again in a moment.');
      return;
    }
    const [{ stream, error }] = await Promise.all([
      openMedia(),
      axios.get(`${API_URL}/api/live-sessions/ice-servers`, { withCredentials: true })
        .then((res) => { if (res.data?.iceServers?.length) iceRef.current = res.data.iceServers; })
        .catch(() => {}) // the public STUN fallback stays in place
    ]);
    if (error) toast.warning(mediaErrorMessage(error));
    localRef.current = stream;
    setLocalStream(stream);
    setAudioOn(Boolean(stream?.getAudioTracks().length));
    setVideoOn(Boolean(stream?.getVideoTracks().length));
    sessionRef.current = target;
    setSession(target);
    socket.emit('join_video_session', { session_id: target.session_id });
  };

  const leave = () => {
    socket?.emit('leave_video_session');
    teardown();
    onClosedRef.current?.();
  };

  const toggle = (kind) => {
    const track = localRef.current?.getTracks().find((t) => t.kind === kind);
    if (!track) {
      toast.warning(kind === 'audio' ? 'No microphone available.' : 'No camera available.');
      return;
    }
    track.enabled = !track.enabled;
    if (kind === 'audio') {
      setAudioOn(track.enabled);
      socket?.emit('toggle_audio', { is_audio_on: track.enabled });
    } else {
      setVideoOn(track.enabled);
      socket?.emit('toggle_video', { is_video_on: track.enabled });
    }
  };

  const stopScreenShare = async () => {
    screenRef.current?.getTracks().forEach((t) => t.stop());
    screenRef.current = null;
    setScreenStream(null);
    await replaceVideoTrack(localRef.current?.getVideoTracks()[0] || null);
    socket?.emit('toggle_screen_share', { is_sharing_screen: false });
  };

  const toggleScreenShare = async () => {
    if (screenRef.current) {
      await stopScreenShare();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenRef.current = stream;
      setScreenStream(stream);
      stream.getVideoTracks()[0].onended = stopScreenShare; // the browser's own "Stop sharing" bar
      await replaceVideoTrack(stream.getVideoTracks()[0]);
      socket?.emit('toggle_screen_share', { is_sharing_screen: true });
    } catch (err) {
      if (err.name !== 'NotAllowedError') toast.error('Screen sharing is not supported here.');
    }
  };

  return {
    session, participants, hostUserId, remotes, localStream, screenStream, audioOn, videoOn,
    selfSocketId: socket?.id,
    join, leave, toggleAudio: () => toggle('audio'), toggleVideo: () => toggle('video'), toggleScreenShare,
    endForAll: () => socket?.emit('end_video_session', { session_id: session?.session_id }),
    removeParticipant: (id) => socket?.emit('remove_participant', { session_id: session?.session_id, target_socket_id: id })
  };
};
