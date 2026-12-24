import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import AppLayout from '../components/AppLayout';
import CourseSelect from '../components/CourseSelect';
import SessionChatPanel from '../components/SessionChatPanel';
import {
  PenTool,
  Eraser,
  Minus,
  Square,
  Circle,
  Type,
  Undo2,
  Redo2,
  Trash2,
  Download,
  Save,
  Plus,
  Lock,
  Unlock,
  MessageSquare
} from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const newActionId = () => `act_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
// The server refuses actions over 16 KB. Whole-pixel points spaced 2px apart keep
// strokes small, and a very long stroke is sent in joined pieces.
const MIN_POINT_DISTANCE = 2;
const MAX_POINTS = 500;
const COLORS = ['#111318', '#2563EB', '#DC2626', '#16A34A', '#D97706', '#9333EA'];

export default function Whiteboard() {
  const { user } = useAuth();
  const { socket } = useSocket();

  const [sessions, setSessions] = useState([]);
  const [activeBoard, setActiveBoard] = useState(null);
  const [newBoardName, setNewBoardName] = useState('');
  const [courseId, setCourseId] = useState('');
  const [params, setParams] = useSearchParams();
  const [canDraw, setCanDraw] = useState(false);

  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState('#111318');
  const [lineWidth, setLineWidth] = useState(3);

  const [actions, setActions] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [showChat, setShowChat] = useState(false);

  const canvasRef = useRef(null);
  const isDrawingRef = useRef(false);
  const currentStrokeRef = useRef(null);
  const activeBoardRef = useRef(null);

  useEffect(() => {
    activeBoardRef.current = activeBoard;
  }, [activeBoard]);

  const loadBoards = async () => {
    try {
      const res = await axios.get(`${API_URL}/api/whiteboard`, { withCredentials: true });
      setSessions(res.data || []);
    } catch (err) {
      console.error('Failed to load whiteboards:', err);
    }
  };

  useEffect(() => {
    loadBoards();
  }, []);

  const redrawCanvas = useCallback((actionList) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    (actionList || []).forEach((act) => {
      ctx.strokeStyle = act.tool === 'eraser' ? '#FFFFFF' : (act.color || '#111318');
      ctx.fillStyle = act.color || '#111318';
      ctx.lineWidth = act.lineWidth || 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (act.tool === 'pen' || act.tool === 'eraser') {
        const pts = act.points || [];
        if (pts.length < 2) return;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        ctx.stroke();
      } else if (act.tool === 'line') {
        ctx.beginPath();
        ctx.moveTo(act.start.x, act.start.y);
        ctx.lineTo(act.end.x, act.end.y);
        ctx.stroke();
      } else if (act.tool === 'rect') {
        ctx.strokeRect(
          act.start.x,
          act.start.y,
          act.end.x - act.start.x,
          act.end.y - act.start.y
        );
      } else if (act.tool === 'circle') {
        const r = Math.hypot(act.end.x - act.start.x, act.end.y - act.start.y);
        ctx.beginPath();
        ctx.arc(act.start.x, act.start.y, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (act.tool === 'text' && act.text) {
        ctx.font = `${Math.max(14, (act.lineWidth || 3) * 5)}px Inter, sans-serif`;
        ctx.fillText(act.text, act.start.x, act.start.y);
      }
    });
  }, []);

  useEffect(() => {
    redrawCanvas(actions);
  }, [actions, redrawCanvas]);

  useEffect(() => {
    if (!socket) return;

    const onSync = ({ actions: synced, can_draw }) => {
      setActions(synced || []);
      setCanDraw(!!can_draw);
    };
    const onDraw = ({ action }) => {
      setActions((prev) => (prev.some((a) => a.id === action.id) ? prev : [...prev, action]));
    };
    const onUndo = ({ undone_action_id }) => {
      setActions((prev) => prev.filter((a) => a.id !== undone_action_id));
    };
    const onRedo = onDraw;
    const onClear = () => {
      setActions([]);
    };
    const onPermChanged = ({ user_id, can_draw }) => {
      if (user_id === user?.user_id) {
        setCanDraw(!!can_draw);
        toast.info(can_draw ? 'Host granted you drawing permission' : 'Drawing permission revoked');
      }
    };
    const onClosed = () => {
      if (!activeBoardRef.current) return;
      toast.info('This whiteboard was closed by its owner');
      setActiveBoard(null);
      loadBoards();
    };
    // Someone new arrived: the owner needs them in the permissions list.
    const onUserJoined = async ({ user_id }) => {
      const board = activeBoardRef.current;
      if (!board || user_id === user?.user_id) return;
      const isOwner = board.created_by === user?.user_id || user?.role === 'ADMIN';
      if (!isOwner || (board.participants || []).some((p) => p.user_id === user_id)) return;
      try {
        const res = await axios.get(`${API_URL}/api/whiteboard/${board.session_id}`, { withCredentials: true });
        setActiveBoard((prev) => (prev?.session_id === board.session_id ? { ...prev, participants: res.data.participants } : prev));
      } catch { /* the list refreshes when the board is reopened */ }
    };
    const onWbError = ({ message }) => {
      toast.error(message || 'Whiteboard error');
    };

    socket.on('wb_state_sync', onSync);
    socket.on('wb_draw', onDraw);
    socket.on('wb_undo', onUndo);
    socket.on('wb_redo', onRedo);
    socket.on('wb_clear', onClear);
    socket.on('permission_changed', onPermChanged);
    socket.on('wb_error', onWbError);
    socket.on('whiteboard_closed', onClosed);
    socket.on('wb_user_joined', onUserJoined);

    return () => {
      socket.off('wb_state_sync', onSync);
      socket.off('wb_draw', onDraw);
      socket.off('wb_undo', onUndo);
      socket.off('wb_redo', onRedo);
      socket.off('wb_clear', onClear);
      socket.off('permission_changed', onPermChanged);
      socket.off('wb_error', onWbError);
      socket.off('whiteboard_closed', onClosed);
      socket.off('wb_user_joined', onUserJoined);
    };
  }, [socket, user]);

  useEffect(() => {
    if (!socket || !activeBoard?.session_id) return;
    const { session_id } = activeBoard;
    if (socket.connected) socket.emit('wb_join', { session_id });

    const handleReconnect = () => {
      if (activeBoardRef.current?.session_id) {
        socket.emit('wb_join', { session_id: activeBoardRef.current.session_id });
      }
    };
    socket.on('connect', handleReconnect);
    return () => {
      socket.off('connect', handleReconnect);
      socket.emit('wb_leave', { session_id }); // also when navigating to another page
    };
  }, [socket, activeBoard?.session_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const joinBoard = async (board) => {
    try {
      const res = await axios.get(`${API_URL}/api/whiteboard/${board.session_id}`, { withCredentials: true });
      const data = res.data;
      const isHostOrAdmin = data.created_by === user?.user_id || user?.role === 'ADMIN';
      const participant = (data.participants || []).find((p) => p.user_id === user?.user_id);
      setCanDraw(isHostOrAdmin || (participant ? !!participant.can_draw : !!data.group_id));
      setActions(data.actions || []);
      setRedoStack([]);
      setActiveBoard(data);
    } catch (err) {
      toast.error('Failed to open whiteboard');
    }
  };

  // Opened with ?board=... (from a study group's page).
  const wanted = params.get('board');
  useEffect(() => {
    if (!wanted) return;
    setParams({}, { replace: true });
    joinBoard({ session_id: wanted });
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCreateBoard = async (e) => {
    e.preventDefault();
    if (!newBoardName.trim()) return;
    try {
      const res = await axios.post(
        `${API_URL}/api/whiteboard`,
        { name: newBoardName.trim(), course_id: courseId || undefined },
        { withCredentials: true }
      );
      setNewBoardName('');
      await loadBoards();
      await joinBoard(res.data);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to create whiteboard');
    }
  };

  const getCoords = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - rect.left) / rect.width) * canvas.width),
      y: Math.round(((e.clientY - rect.top) / rect.height) * canvas.height)
    };
  };

  const handlePointerDown = (e) => {
    if (!canDraw || !activeBoard) return;
    const pos = getCoords(e);

    if (tool === 'text') {
      const text = window.prompt('Enter text to place on board:');
      if (!text) return;
      const action = {
        id: newActionId(),
        tool: 'text',
        color,
        lineWidth,
        start: pos,
        text
      };
      setActions((prev) => [...prev, action]);
      setRedoStack([]);
      socket?.emit('wb_draw', { session_id: activeBoard.session_id, action });
      return;
    }

    e.currentTarget.setPointerCapture?.(e.pointerId); // keep the stroke if the pointer leaves the canvas
    isDrawingRef.current = true;
    currentStrokeRef.current = {
      id: newActionId(),
      tool,
      color,
      lineWidth: tool === 'eraser' ? lineWidth * 4 : lineWidth,
      start: pos,
      end: pos,
      points: [pos]
    };
  };

  const handlePointerMove = (e) => {
    if (!isDrawingRef.current || !currentStrokeRef.current) return;
    const pos = getCoords(e);
    const stroke = currentStrokeRef.current;
    stroke.end = pos;
    if (tool === 'pen' || tool === 'eraser') {
      const last = stroke.points[stroke.points.length - 1];
      if (Math.hypot(pos.x - last.x, pos.y - last.y) < MIN_POINT_DISTANCE) return;
      stroke.points.push(pos);
      if (stroke.points.length >= MAX_POINTS) {
        commitStroke(stroke);
        currentStrokeRef.current = { ...stroke, id: newActionId(), start: pos, points: [pos] };
        return;
      }
    }
    redrawCanvas([...actions, stroke]);
  };

  const commitStroke = (stroke) => {
    // Shapes are defined by start/end; only freehand strokes need their points.
    const action = stroke.tool === 'pen' || stroke.tool === 'eraser' ? stroke : { ...stroke, points: undefined };
    setActions((prev) => [...prev, action]);
    setRedoStack([]);
    socket?.emit('wb_draw', { session_id: activeBoard.session_id, action });
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current || !currentStrokeRef.current || !activeBoard) return;
    isDrawingRef.current = false;
    const completed = currentStrokeRef.current;
    currentStrokeRef.current = null;
    commitStroke(completed);
  };

  const handleUndo = () => {
    if (!canDraw || actions.length === 0 || !activeBoard) return;
    const last = actions[actions.length - 1];
    setActions((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, last]);
    socket?.emit('wb_undo', { session_id: activeBoard.session_id, undone_action_id: last.id });
  };

  const handleRedo = () => {
    if (!canDraw || redoStack.length === 0 || !activeBoard) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setActions((prev) => [...prev, next]);
    socket?.emit('wb_redo', { session_id: activeBoard.session_id, action: next });
  };

  const handleClear = () => {
    if (!canDraw || !activeBoard) return;
    setActions([]);
    setRedoStack([]);
    socket?.emit('wb_clear', { session_id: activeBoard.session_id });
  };

  const handleSave = async () => {
    if (!canDraw || !activeBoard) return;
    try {
      await axios.put(
        `${API_URL}/api/whiteboard/${activeBoard.session_id}/actions`,
        { actions },
        { withCredentials: true }
      );
      toast.success('Whiteboard saved');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save whiteboard');
    }
  };

  const handleExport = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeBoard?.name || 'whiteboard'}.png`;
    a.click();
  };

  const toggleParticipantDraw = async (participant) => {
    if (!activeBoard) return;
    try {
      const res = await axios.patch(
        `${API_URL}/api/whiteboard/${activeBoard.session_id}/permission`,
        { user_id: participant.user_id, can_draw: !participant.can_draw },
        { withCredentials: true }
      );
      setActiveBoard((prev) => ({ ...prev, participants: res.data.participants }));
      toast.success(`Updated draw permission for ${participant.name}`);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update permission');
    }
  };

  const isBoardOwner = activeBoard && (activeBoard.created_by === user?.user_id || user?.role === 'ADMIN');

  return (
    <AppLayout
      title="Collaborative Whiteboard"
      subtitle="Real-time synchronized drawing board with host-controlled permissions"
    >
      {!activeBoard ? (
        <div className="space-y-6">
          <form onSubmit={handleCreateBoard} className="eh-panel p-5 flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              required
              value={newBoardName}
              onChange={(e) => setNewBoardName(e.target.value)}
              placeholder="New whiteboard title..."
              className="eh-input flex-1"
            />
            <CourseSelect value={courseId} onChange={setCourseId} className="eh-input sm:w-60" />
            <button type="submit" className="eh-btn-primary px-5 py-2.5 shrink-0">
              <Plus size={16} /> Create Whiteboard
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {sessions.map((b) => (
              <div key={b.session_id} className="eh-panel p-5 flex flex-col justify-between gap-4">
                <div>
                  <span className={b.is_active ? 'eh-badge-emerald' : 'eh-badge-slate'}>
                    {b.is_active ? 'Active' : 'Closed'}
                  </span>
                  <h3 className="font-heading font-bold text-base mt-2">{b.name}</h3>
                  <p className="text-xs text-muted-foreground mt-1">Host: {b.creator_name}</p>
                </div>
                <button onClick={() => joinBoard(b)} className="eh-btn-primary w-full py-2 text-xs">
                  Open Board
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="eh-panel p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => {
                  setActiveBoard(null);
                  loadBoards();
                }}
                className="eh-btn-outline px-3 py-1.5 text-xs mr-2"
              >
                All Boards
              </button>

              {[
                { id: 'pen', icon: PenTool },
                { id: 'eraser', icon: Eraser },
                { id: 'line', icon: Minus },
                { id: 'rect', icon: Square },
                { id: 'circle', icon: Circle },
                { id: 'text', icon: Type }
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    disabled={!canDraw}
                    onClick={() => setTool(t.id)}
                    className={`p-2 rounded-lg border transition-colors ${
                      tool === t.id ? 'bg-foreground text-background border-foreground' : 'border-border hover:bg-muted'
                    }`}
                  >
                    <Icon size={15} />
                  </button>
                );
              })}

              <div className="flex items-center gap-1 mx-2">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    disabled={!canDraw}
                    onClick={() => setColor(c)}
                    className={`w-5 h-5 rounded-full border-2 ${color === c ? 'border-primary scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              <input
                type="range"
                min={1}
                max={12}
                disabled={!canDraw}
                value={lineWidth}
                onChange={(e) => setLineWidth(Number(e.target.value))}
                className="w-20"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className={canDraw ? 'eh-badge-emerald text-[11px] mr-2' : 'eh-badge-slate text-[11px] mr-2'}>
                {canDraw ? 'Draw Access' : 'View Only'}
              </span>
              <button onClick={handleUndo} disabled={!canDraw} className="p-2 rounded-lg border border-border hover:bg-muted">
                <Undo2 size={15} />
              </button>
              <button onClick={handleRedo} disabled={!canDraw} className="p-2 rounded-lg border border-border hover:bg-muted">
                <Redo2 size={15} />
              </button>
              <button onClick={handleClear} disabled={!canDraw} className="p-2 rounded-lg border border-border hover:bg-destructive/10 hover:text-destructive">
                <Trash2 size={15} />
              </button>
              <button onClick={handleSave} disabled={!canDraw} className="eh-btn-outline px-3 py-1.5 text-xs">
                <Save size={14} /> Save
              </button>
              <button onClick={() => setShowChat(!showChat)} aria-pressed={showChat} className="eh-btn-outline px-3 py-1.5 text-xs">
                <MessageSquare size={14} /> Chat
              </button>
              <button onClick={handleExport} className="eh-btn-primary px-3 py-1.5 text-xs">
                <Download size={14} /> Export PNG
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className={`${isBoardOwner || showChat ? 'lg:col-span-9' : 'lg:col-span-12'} eh-panel overflow-hidden bg-white h-fit`}>
              <canvas
                ref={canvasRef}
                width={1200}
                height={700}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`w-full h-auto block touch-none ${canDraw ? 'cursor-crosshair' : 'cursor-not-allowed'}`}
              />
            </div>

            {(isBoardOwner || showChat) && (
              <div className="lg:col-span-3 space-y-4">
            {isBoardOwner && (
              <div className="eh-panel p-4 space-y-3 h-fit">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Drawing Permissions
                </h3>
                <div className="space-y-2">
                  {(activeBoard.participants || []).map((p) => (
                    <div key={p.user_id} className="flex items-center justify-between gap-2 text-xs p-2 rounded-xl bg-muted/50">
                      <span className="truncate font-medium">{p.name}</span>
                      {p.user_id === activeBoard.created_by ? (
                        <span className="text-primary font-semibold">Host</span>
                      ) : (
                        <button
                          onClick={() => toggleParticipantDraw(p)}
                          className="p-1.5 rounded-lg border border-border bg-card hover:bg-muted"
                          title={p.can_draw ? 'Revoke draw access' : 'Grant draw access'}
                        >
                          {p.can_draw ? <Unlock size={13} className="text-emerald-600" /> : <Lock size={13} className="text-muted-foreground" />}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
              {showChat && (
                <div className="h-[420px]">
                  <SessionChatPanel sessionId={activeBoard.session_id} onClose={() => setShowChat(false)} />
                </div>
              )}
              </div>
            )}
          </div>
        </div>
      )}
    </AppLayout>
  );
}
