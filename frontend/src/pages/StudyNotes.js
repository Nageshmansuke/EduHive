import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import {
  FileText,
  Plus,
  Search,
  Lock,
  Globe,
  Trash2,
  Edit3,
  Upload,
  ExternalLink,
  Share2
} from 'lucide-react';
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

export default function StudyNotes() {
  const { user } = useAuth();
  const [notes, setNotes] = useState([]);
  const [sharedNotes, setSharedNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [tab, setTab] = useState('ALL');
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);

  const loadNotes = async (targetPage = 1, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const notesPromise = axios.get(`${API_URL}/api/notes`, {
        params: { page: targetPage, limit: PAGE_SIZE },
        withCredentials: true
      });
      const sharedPromise = append
        ? Promise.resolve(null)
        : axios.get(`${API_URL}/api/notes/shared/with-me`, { withCredentials: true });

      const [notesRes, sharedRes] = await Promise.allSettled([notesPromise, sharedPromise]);
      if (notesRes.status === 'fulfilled') {
        const incoming = Array.isArray(notesRes.value.data) ? notesRes.value.data : [];
        setNotes((prev) => (append ? mergeUniqueById(prev, incoming, 'note_id') : incoming));
        setPage(targetPage);
        setHasMore(notesRes.value.headers['x-has-more'] === 'true');
      } else {
        const msg = notesRes.reason?.response?.data?.error || 'Failed to load study notes';
        setError(msg);
        toast.error(msg);
      }
      if (!append && sharedRes.status === 'fulfilled' && sharedRes.value) {
        setSharedNotes((sharedRes.value.data || []).map((item) => item.note).filter(Boolean));
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadNotes(1, false);
    }, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [tab, search]);

  const displayedNotes = useMemo(() => {
    let base = notes;
    if (tab === 'MINE') base = notes.filter((n) => n.user_id === user?.user_id);
    else if (tab === 'PUBLIC') base = notes.filter((n) => n.is_public);
    else if (tab === 'SHARED') base = sharedNotes;

    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (n) =>
        n.title?.toLowerCase().includes(q) ||
        n.content?.toLowerCase().includes(q) ||
        n.user_name?.toLowerCase().includes(q) ||
        (n.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [notes, sharedNotes, tab, search, user]);

  const openCreate = () => {
    setEditingNote(null);
    setTitle('');
    setContent('');
    setTagsText('');
    setIsPublic(false);
    setFile(null);
    setModalOpen(true);
  };

  const openEdit = (note) => {
    setEditingNote(note);
    setTitle(note.title);
    setContent(note.content || '');
    setTagsText((note.tags || []).join(', '));
    setIsPublic(!!note.is_public);
    setFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const tags = tagsText.split(',').map((t) => t.trim()).filter(Boolean);
      if (editingNote) {
        const res = await axios.patch(
          `${API_URL}/api/notes/${editingNote.note_id}`,
          { title, content, tags, is_public: isPublic },
          { withCredentials: true }
        );
        setNotes((prev) => prev.map((n) => (n.note_id === res.data.note_id ? res.data : n)));
        toast.success('Note updated');
      } else if (file) {
        const fd = new FormData();
        fd.append('title', title);
        fd.append('is_public', String(isPublic));
        fd.append('file', file);
        const res = await axios.post(`${API_URL}/api/notes/upload`, fd, {
          withCredentials: true
        });
        setNotes((prev) => [res.data, ...prev]);
        if (tab === 'SHARED' || (tab === 'PUBLIC' && !res.data.is_public)) setTab('MINE');
        toast.success('File note uploaded');
      } else {
        const res = await axios.post(
          `${API_URL}/api/notes`,
          { title, content, tags, is_public: isPublic },
          { withCredentials: true }
        );
        setNotes((prev) => [res.data, ...prev]);
        if (tab === 'SHARED' || (tab === 'PUBLIC' && !res.data.is_public)) setTab('MINE');
        toast.success('Note created');
      }
      setModalOpen(false);
      await loadNotes();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save note');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (noteId) => {
    if (!window.confirm('Delete this note?')) return;
    try {
      await axios.delete(`${API_URL}/api/notes/${noteId}`, { withCredentials: true });
      toast.success('Note deleted');
      loadNotes();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete note');
    }
  };

  return (
    <AppLayout
      title={user?.role === 'TEACHER' ? 'Teacher Notes' : 'Study Notes'}
      subtitle="Create private notes, collaborate with peers, or publish to the community"
    >
      <div className="space-y-6">
        <div className="eh-panel p-4 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'ALL', label: 'All Notes' },
              { id: 'MINE', label: 'My Notes' },
              { id: 'PUBLIC', label: 'Public Community' },
              { id: 'SHARED', label: 'Shared With Me' }
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  tab === t.id
                    ? 'bg-foreground text-background'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notes, tags, authors..."
                className="eh-input pl-9 sm:w-64"
              />
            </div>
            <button onClick={openCreate} className="eh-btn-primary px-4 py-2 shrink-0">
              <Plus size={16} /> New Note
            </button>
          </div>
        </div>

        {loading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="eh-panel h-48 animate-pulse bg-muted/40" />
            ))}
          </div>
        ) : error && displayedNotes.length === 0 ? (
          <div className="eh-panel p-12 text-center space-y-3">
            <FileText size={28} className="mx-auto text-destructive" />
            <h3 className="font-heading font-semibold text-base">Failed to load notes</h3>
            <p className="text-sm text-muted-foreground">{error}</p>
            <button onClick={() => loadNotes(1, false)} className="eh-btn-outline px-4 py-2 text-xs">
              Retry
            </button>
          </div>
        ) : displayedNotes.length === 0 ? (
          <div className="eh-panel p-12 text-center space-y-2">
            <FileText size={28} className="mx-auto text-muted-foreground" />
            <h3 className="font-heading font-semibold text-base">No notes here</h3>
            <p className="text-sm text-muted-foreground">Create a private note or share study material with others.</p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedNotes.map((note) => {
              const isOwner = note.user_id === user?.user_id || user?.role === 'ADMIN';
              const fileHref = note.file_url?.startsWith('http') ? note.file_url : `${API_URL}${note.file_url}`;
              return (
                <div key={note.note_id} className="eh-panel p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className={note.is_public ? 'eh-badge-emerald' : 'eh-badge-slate'}>
                        {note.is_public ? <Globe size={11} /> : <Lock size={11} />}
                        {note.is_public ? 'Public' : 'Private'}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{note.file_type || 'TEXT'}</span>
                    </div>
                    <h3 className="font-heading font-bold text-base line-clamp-1">{note.title}</h3>
                    {note.content && (
                      <p className="text-sm text-muted-foreground line-clamp-3 whitespace-pre-line leading-relaxed">
                        {note.content}
                      </p>
                    )}
                    {note.tags?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {note.tags.slice(0, 4).map((tag) => (
                          <span key={tag} className="text-[11px] px-2 py-0.5 rounded-md bg-muted text-muted-foreground">
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-border flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">By {note.user_name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {new Date(note.updated_at || note.created_at).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      {note.file_url && (
                        <a
                          href={fileHref}
                          target="_blank"
                          rel="noreferrer"
                          className="p-2 rounded-lg text-primary hover:bg-primary/10"
                          title="Open attached file"
                        >
                          <ExternalLink size={15} />
                        </a>
                      )}
                      {isOwner && (
                        <>
                          <button
                            onClick={() => openEdit(note)}
                            className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
                            title="Edit note"
                          >
                            <Edit3 size={15} />
                          </button>
                          <button
                            onClick={() => handleDelete(note.note_id)}
                            className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            title="Delete note"
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!loading && tab !== 'SHARED' && notes.length > 0 && (
          <div className="flex flex-col items-center gap-2 pt-2">
            {hasMore ? (
              <button
                onClick={() => loadNotes(page + 1, true)}
                disabled={loadingMore}
                className="eh-btn-outline px-5 py-2 text-xs"
              >
                {loadingMore ? 'Loading more...' : 'Load More Notes'}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">You have reached the end of the list.</p>
            )}
          </div>
        )}
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-bold">
              {editingNote ? 'Edit Note' : 'Create Study Note'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4 mt-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Title
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Dynamic Programming Patterns"
                className="eh-input"
              />
            </div>

            {(!editingNote && !file) || editingNote ? (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Content
                </label>
                <textarea
                  rows={5}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Write your notes here..."
                  className="eh-input"
                />
              </div>
            ) : null}

            {!editingNote && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Or Upload File (PDF / Markdown / Text)
                </label>
                <div className="flex items-center gap-2">
                  <Upload size={16} className="text-muted-foreground shrink-0" />
                  <input
                    type="file"
                    accept=".pdf,.md,.txt"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="eh-input"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Tags (comma separated)
              </label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="algorithms, exam-prep"
                className="eh-input"
              />
            </div>

            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="rounded border-border"
              />
              <span>Make this note public to the EduHive community</span>
            </label>

            <button type="submit" disabled={saving} className="eh-btn-primary w-full py-2.5">
              {saving ? 'Saving...' : editingNote ? 'Save Changes' : 'Create Note'}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
