import React, { useCallback, useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
  Share2,
  Users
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
  const [params] = useSearchParams();
  const groupId = params.get('group'); // set when opened from a study group's page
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

  const [sharingNote, setSharingNote] = useState(null);
  const [collaborators, setCollaborators] = useState([]);
  const [shareEmail, setShareEmail] = useState('');
  const [sharePermission, setSharePermission] = useState('VIEW');

  const loadNotes = useCallback(async (targetPage = 1, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const notesPromise = axios.get(`${API_URL}/api/notes`, {
        params: { page: targetPage, limit: PAGE_SIZE, ...(groupId ? { group_id: groupId } : {}) },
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
        setSharedNotes((sharedRes.value.data || []).filter((item) => item.note).map((item) => ({ ...item.note, my_permission: item.permission_level })));
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [groupId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadNotes(1, false);
    }, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [tab, search, loadNotes]);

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
          { title, content, tags, is_public: isPublic, expected_version: editingNote.version ?? undefined },
          { withCredentials: true }
        );
        setNotes((prev) => prev.map((n) => (n.note_id === res.data.note_id ? res.data : n)));
        toast.success('Note updated');
      } else if (file) {
        const fd = new FormData();
        fd.append('title', title);
        fd.append('is_public', String(isPublic));
        if (groupId) fd.append('group_id', groupId);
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
          { title, content, tags, is_public: isPublic, group_id: groupId || undefined },
          { withCredentials: true }
        );
        setNotes((prev) => [res.data, ...prev]);
        if (tab === 'SHARED' || (tab === 'PUBLIC' && !res.data.is_public)) setTab('MINE');
        toast.success('Note created');
      }
      setModalOpen(false);
      await loadNotes();
    } catch (err) {
      const current = err.response?.data?.current;
      if (err.response?.status === 409 && current) {
        // Keep what they typed and rebase on the newer version, so saving again is a
        // deliberate choice and not a silent overwrite.
        setEditingNote({ ...current, conflict: true });
        toast.error('Someone else changed this note while you were editing. Review their version below.');
        return;
      }
      toast.error(err.response?.data?.error || 'Failed to save note');
    } finally {
      setSaving(false);
    }
  };

  const loadCollaborators = async (noteId) => {
    const res = await axios.get(`${API_URL}/api/notes/${noteId}/collaborators`, { withCredentials: true });
    setCollaborators(res.data || []);
  };

  const openShare = (note) => {
    setSharingNote(note);
    setCollaborators([]);
    setShareEmail('');
    setSharePermission('VIEW');
    loadCollaborators(note.note_id).catch(() => toast.error('Failed to load collaborators'));
  };

  const handleShare = async (e) => {
    e.preventDefault();
    try {
      const res = await axios.post(
        `${API_URL}/api/notes/${sharingNote.note_id}/share`,
        { email: shareEmail.trim(), permission_level: sharePermission },
        { withCredentials: true }
      );
      toast.success(`Shared with ${res.data.shared_with_name}`);
      setShareEmail('');
      await loadCollaborators(sharingNote.note_id);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to share note');
    }
  };

  const handleUnshare = async (collab) => {
    try {
      await axios.delete(`${API_URL}/api/notes/${sharingNote.note_id}/share/${collab.collaboration_id}`, { withCredentials: true });
      setCollaborators((prev) => prev.filter((c) => c.collaboration_id !== collab.collaboration_id));
    } catch (err) {
      toast.error('Failed to remove access');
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
      title={groupId ? 'Group Notes' : user?.role === 'TEACHER' ? 'Teacher Notes' : 'Study Notes'}
      subtitle={groupId ? 'Every member of the group can read and edit these notes' : 'Create private notes, collaborate with peers, or publish to the community'}
    >
      <div className="space-y-6">
        <div className="eh-panel p-4 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {groupId && <Link to={`/groups/${groupId}`} className="eh-btn-outline px-3.5 py-1.5 text-xs">Back to group</Link>}
            {!groupId && [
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {displayedNotes.map((note) => {
              const isOwner = note.user_id === user?.user_id || user?.role === 'ADMIN';
              const canEdit = isOwner || note.group_id || note.my_permission === 'EDIT';
              const fileHref = note.file_url?.startsWith('http') ? note.file_url : `${API_URL}${note.file_url}`;
              return (
                <div key={note.note_id} className="eh-panel p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className={note.is_public ? 'eh-badge-emerald' : 'eh-badge-slate'}>
                        {note.is_public ? <Globe size={11} /> : note.group_id ? <Users size={11} /> : <Lock size={11} />}
                        {note.is_public ? 'Public' : note.group_id ? 'Group' : 'Private'}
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
                      {canEdit && (
                        <button
                          onClick={() => openEdit(note)}
                          className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
                          title="Edit note" aria-label="Edit note"
                        >
                          <Edit3 size={15} />
                        </button>
                      )}
                      {isOwner && (
                        <>
                          <button
                            onClick={() => openShare(note)}
                            className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
                            title="Share note" aria-label="Share note"
                          >
                            <Share2 size={15} />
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
            {editingNote?.conflict && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-1.5" role="alert">
                <p className="font-semibold">Current saved version:</p>
                <p className="whitespace-pre-wrap max-h-32 overflow-y-auto">{editingNote.content || '(empty)'}</p>
                <p>Your text is still in the form. Saving now replaces the version above.</p>
              </div>
            )}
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

            {(!editingNote || editingNote.user_id === user?.user_id || user?.role === 'ADMIN') && (<label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="rounded border-border"
              />
              <span>Make this note public to the EduHive community</span>
            </label>)}

            <button type="submit" disabled={saving} className="eh-btn-primary w-full py-2.5">
              {saving ? 'Saving...' : editingNote ? 'Save Changes' : 'Create Note'}
            </button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(sharingNote)} onOpenChange={(open) => !open && setSharingNote(null)}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-bold">Share note</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleShare} className="flex flex-col sm:flex-row gap-2 mt-2">
            <input
              type="email" required value={shareEmail} onChange={(e) => setShareEmail(e.target.value)}
              placeholder="classmate@example.com" aria-label="Email address" className="eh-input flex-1"
            />
            <select value={sharePermission} onChange={(e) => setSharePermission(e.target.value)} aria-label="Permission" className="eh-input sm:w-28">
              <option value="VIEW">Can view</option>
              <option value="EDIT">Can edit</option>
            </select>
            <button type="submit" className="eh-btn-primary px-4 py-2">Share</button>
          </form>
          <ul className="space-y-2">
            {collaborators.map((c) => (
              <li key={c.collaboration_id} className="flex items-center justify-between gap-2 text-sm p-2 rounded-xl bg-muted/50">
                <span className="truncate">{c.shared_with_name} <span className="text-muted-foreground">({c.permission_level === 'EDIT' ? 'can edit' : 'can view'})</span></span>
                <button onClick={() => handleUnshare(c)} className="text-xs text-destructive shrink-0">Remove</button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
