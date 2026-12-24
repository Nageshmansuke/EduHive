import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import { Brain, Send, Plus, Trash2, AlertTriangle, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const SUBJECTS = ['General', 'Computer Science', 'Mathematics', 'Physics', 'Chemistry', 'Biology', 'History', 'Literature'];

export default function AIAssistant() {
  const { user } = useAuth();
  const [aiStatus, setAiStatus] = useState({ ai_available: true, checked: false, message: '' });
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(`chat_${user?.user_id || 'u'}_${Date.now()}`);
  const [messages, setMessages] = useState([]);
  const [subject, setSubject] = useState('General');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef(null);

  const loadStatusAndSessions = async () => {
    try {
      const [statusRes, sessRes] = await Promise.all([
        axios.get(`${API_URL}/api/ai/status`, { withCredentials: true }),
        axios.get(`${API_URL}/api/ai/chat/sessions`, { withCredentials: true })
      ]);
      setAiStatus({ ...statusRes.data, checked: true });
      setSessions(sessRes.data || []);
    } catch (err) {
      setAiStatus({ ai_available: false, checked: true, message: 'Unable to check AI service status.' });
    }
  };

  useEffect(() => {
    loadStatusAndSessions();
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const loadSessionHistory = async (sessionId) => {
    setActiveSessionId(sessionId);
    try {
      const res = await axios.get(`${API_URL}/api/ai/chat/history/${sessionId}`, { withCredentials: true });
      setMessages(res.data?.messages || []);
    } catch (err) {
      toast.error('Failed to load conversation');
    }
  };

  const startNewChat = () => {
    setActiveSessionId(`chat_${user?.user_id || 'u'}_${Date.now()}`);
    setMessages([]);
  };

  const clearConversation = async () => {
    try {
      await axios.delete(`${API_URL}/api/ai/chat/history/${activeSessionId}`, { withCredentials: true });
      setMessages([]);
      loadStatusAndSessions();
      toast.success('Conversation cleared');
    } catch (err) {
      toast.error('Failed to clear conversation');
    }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!input.trim() || sending) return;
    const text = input.trim();
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setSending(true);
    try {
      const res = await axios.post(
        `${API_URL}/api/ai/chat`,
        { message: text, session_id: activeSessionId, subject },
        { withCredentials: true }
      );
      setMessages((prev) => [...prev, { role: 'assistant', content: res.data.response }]);
      loadStatusAndSessions();
    } catch (err) {
      const errMsg = err.response?.data?.error || 'AI service unavailable';
      toast.error(errMsg);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Service notice: ${errMsg}`, isError: true }
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <AppLayout
      title="AI Academic Assistant"
      subtitle="Subject-aware doubt solving, concept explanations, and problem walkthroughs"
    >
      <div className="space-y-4">
        {aiStatus.checked && !aiStatus.ai_available && (
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-sm">
            <AlertTriangle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">Gemini AI Service Unavailable</p>
              <p className="text-muted-foreground mt-0.5">
                {aiStatus.message || 'Configure GEMINI_API_KEY in backend/.env and restart the backend server to enable live AI responses.'}
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 h-[calc(100vh-14rem)] min-h-[520px]">
          {/* Sidebar: Sessions */}
          <div className="eh-panel p-4 flex flex-col justify-between overflow-hidden">
            <div className="space-y-3 overflow-y-auto">
              <button onClick={startNewChat} className="eh-btn-primary w-full py-2.5 text-xs">
                <Plus size={15} /> New Conversation
              </button>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Subject Focus
                </p>
                <select
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="eh-input text-xs py-2"
                >
                  {SUBJECTS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div className="pt-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                  Recent Chats
                </p>
                {sessions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No saved conversations yet.</p>
                ) : (
                  <div className="space-y-1">
                    {sessions.map((s) => (
                      <button
                        key={s.session_id}
                        onClick={() => loadSessionHistory(s.session_id)}
                        className={`w-full text-left px-3 py-2 rounded-xl text-xs transition-colors flex items-center gap-2 ${
                          activeSessionId === s.session_id
                            ? 'bg-foreground text-background font-semibold'
                            : 'hover:bg-muted text-foreground'
                        }`}
                      >
                        <MessageSquare size={13} className="shrink-0" />
                        <span className="truncate">{s.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Chat Area */}
          <div className="lg:col-span-3 eh-panel flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Brain size={18} className="text-primary" />
                <span className="font-heading font-semibold text-sm">
                  {subject} Tutor
                </span>
                <span className={aiStatus.ai_available ? 'eh-badge-emerald text-[10px]' : 'eh-badge-slate text-[10px]'}>
                  {aiStatus.ai_available ? 'Gemini Online' : 'Unavailable'}
                </span>
              </div>
              {messages.length > 0 && (
                <button onClick={clearConversation} className="text-xs text-muted-foreground hover:text-destructive flex items-center gap-1">
                  <Trash2 size={13} /> Clear
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-muted flex items-center justify-center">
                    <Brain size={24} className="text-primary" />
                  </div>
                  <h3 className="font-heading font-bold text-lg">Ask an academic question</h3>
                  <p className="text-sm text-muted-foreground">
                    Select a subject on the left and ask for concept explanations, step-by-step problem solving, code debugging, or exam prep.
                  </p>
                </div>
              ) : (
                messages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                        m.role === 'user'
                          ? 'bg-foreground text-background'
                          : m.isError
                          ? 'bg-destructive/10 text-destructive border border-destructive/20'
                          : 'bg-muted/70 text-foreground border border-border'
                      }`}
                    >
                      {m.content}
                    </div>
                  </div>
                ))
              )}
              {sending && (
                <div className="flex justify-start">
                  <div className="bg-muted/70 border border-border rounded-2xl px-4 py-3 text-xs text-muted-foreground">
                    Thinking...
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            <form onSubmit={handleSend} className="p-4 border-t border-border flex gap-3">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask a doubt or paste a problem..."
                className="eh-input flex-1"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="eh-btn-primary px-4 py-2.5 shrink-0"
              >
                <Send size={16} />
              </button>
            </form>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
