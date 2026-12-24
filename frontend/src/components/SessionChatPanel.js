import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Clock, MessageCircle, RotateCw, Send, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSessionChat } from '../hooks/useSessionChat';
import { EmptyState } from './PageState';

const MAX_LENGTH = 1000;

const Status = ({ msg, onRetry }) => {
  if (msg.status === 'sending') return <span className="inline-flex items-center gap-1"><Clock size={10} /> Sending</span>;
  if (msg.status === 'failed') {
    return (
      <button onClick={() => onRetry(msg)} className="inline-flex items-center gap-1 text-destructive" data-testid="chat-retry">
        <RotateCw size={10} /> {msg.failure}. Tap to retry
      </button>
    );
  }
  return new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const SessionChatPanel = ({ sessionId, onClose, title = 'Session Chat' }) => {
  const { user } = useAuth();
  const { messages, send, retry, hasOlder, loadOlder, online, connected, error } = useSessionChat(sessionId);
  const [input, setInput] = useState('');
  const listRef = useRef(null);
  const newest = messages[messages.length - 1];
  const newestKey = newest?.client_message_id || newest?.message_id;
  const newestIsMine = newest?.user_id === user?.user_id;

  // Follow new messages, unless the reader has scrolled up into the history.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (newestIsMine || el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight;
  }, [newestKey, newestIsMine]);

  const submit = (e) => {
    e.preventDefault();
    if (!input.trim()) return;
    send(input);
    setInput('');
  };

  return (
    <section className="eh-panel flex flex-col h-full overflow-hidden" aria-label="Session chat" data-testid="session-chat-panel">
      <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageCircle size={16} className="text-primary shrink-0" />
          <h4 className="text-sm font-semibold font-heading truncate">{title}</h4>
          {online > 0 && <span className="text-xs text-muted-foreground shrink-0" data-testid="chat-online">{online} online</span>}
        </div>
        {onClose && (
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted" aria-label="Close chat"><X size={15} /></button>
        )}
      </header>

      {(!connected || error) && (
        <p className="px-4 py-2 text-xs bg-amber-500/10 text-foreground flex items-center gap-2 shrink-0" role="status">
          <AlertCircle size={13} className="shrink-0" /> {connected ? error : 'Reconnecting. Messages will catch up automatically.'}
        </p>
      )}

      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3" aria-live="polite">
        {hasOlder && (
          <button onClick={loadOlder} className="eh-btn-outline w-full py-1.5 text-xs">Load older messages</button>
        )}
        {messages.length === 0 && !error && (
          <EmptyState icon={MessageCircle} title="No messages yet" description="Start the conversation!" className="border-none shadow-none bg-transparent p-6" />
        )}
        {messages.map((msg) => {
          const isMe = msg.user_id === user?.user_id;
          return (
            <div key={msg.client_message_id || msg.message_id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`} data-testid="chat-message">
              {!isMe && <p className="eh-meta mb-0.5 ml-1">{msg.user_name}</p>}
              <p className={`max-w-[85%] px-3 py-2 text-sm rounded-[10px] leading-relaxed break-words whitespace-pre-wrap ${isMe ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'} ${msg.status === 'sending' ? 'opacity-70' : ''}`}>
                {msg.message}
              </p>
              <p className="eh-meta mt-1 mx-1"><Status msg={msg} onRetry={retry} /></p>
            </div>
          );
        })}
      </div>

      <form onSubmit={submit} className="p-3 border-t border-border flex items-center gap-2 shrink-0">
        <input
          type="text" placeholder="Type a message..." aria-label="Message" maxLength={MAX_LENGTH}
          value={input} onChange={(e) => setInput(e.target.value)}
          data-testid="session-chat-input" className="eh-input flex-1 min-w-0"
        />
        <button type="submit" disabled={!input.trim()} aria-label="Send" data-testid="session-chat-send" className="eh-btn-primary p-2.5 shrink-0">
          <Send size={15} />
        </button>
      </form>
    </section>
  );
};

export default SessionChatPanel;
