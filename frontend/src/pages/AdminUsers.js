import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import SubjectPicker from '../components/SubjectPicker';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Search, ShieldAlert, ShieldCheck, Trash2, Users } from 'lucide-react';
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

export default function AdminUsers() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [editing, setEditing] = useState(null); // teacher whose subjects are open

  const loadUsers = async (targetPage = 1, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`${API_URL}/api/admin/users`, {
        params: { page: targetPage, limit: PAGE_SIZE },
        withCredentials: true
      });
      const incoming = Array.isArray(res.data) ? res.data : [];
      setUsers((prev) => (append ? mergeUniqueById(prev, incoming, 'user_id') : incoming));
      setPage(targetPage);
      setHasMore(res.headers['x-has-more'] === 'true');
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to fetch users';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadUsers(1, false);
    }, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [roleFilter, search]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const matchesRole = roleFilter === 'ALL' || u.role === roleFilter;
      const matchesSearch = !q || u.name?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q);
      return matchesRole && matchesSearch;
    });
  }, [users, search, roleFilter]);

  const handleRoleChange = async (userId, role) => {
    try {
      await axios.patch(`${API_URL}/api/admin/users/${userId}/role`, { role }, { withCredentials: true });
      toast.success('Role updated');
      loadUsers();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update role');
    }
  };

  const saveSubjects = async () => {
    try {
      const { user_id, subjects } = editing;
      await axios.patch(`${API_URL}/api/admin/users/${user_id}/subjects`, { subjects }, { withCredentials: true });
      setUsers((prev) => prev.map((u) => (u.user_id === user_id ? { ...u, subjects } : u)));
      setEditing(null);
      toast.success('Subjects updated');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update subjects');
    }
  };

  const handleToggleBlock = async (target) => {
    const nextBlocked = !target.is_blocked;
    let reason = '';
    if (nextBlocked) {
      reason = window.prompt(`Reason for blocking ${target.name}:`, 'Violation of platform policy') || 'Suspended by administrator';
    }
    try {
      await axios.patch(
        `${API_URL}/api/admin/users/${target.user_id}/block`,
        { is_blocked: nextBlocked, reason },
        { withCredentials: true }
      );
      toast.success(nextBlocked ? 'User blocked' : 'User unblocked');
      loadUsers();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update block status');
    }
  };

  const handleDelete = async (target) => {
    if (!window.confirm(`Permanently delete ${target.name} (${target.email}) and all their owned content?`)) return;
    try {
      await axios.delete(`${API_URL}/api/admin/users/${target.user_id}`, { withCredentials: true });
      toast.success('User deleted');
      loadUsers();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete user');
    }
  };

  return (
    <AppLayout title="User Management" subtitle="Manage student, teacher, and administrator accounts">
      <div className="space-y-6">
        <div className="eh-panel p-4 flex flex-col sm:flex-row gap-3 justify-between">
          <div className="flex flex-wrap gap-2">
            {['ALL', 'STUDENT', 'TEACHER', 'ADMIN'].map((r) => (
              <button
                key={r}
                onClick={() => setRoleFilter(r)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${roleFilter === r
                  ? 'bg-foreground text-background'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
                  }`}
              >
                {r}
              </button>
            ))}
          </div>
          <div className="relative sm:w-64">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or email..."
              className="eh-input pl-9"
            />
          </div>
        </div>

        <div className="eh-panel overflow-x-auto">
          {loading ? (
            <div className="p-8 text-sm text-muted-foreground">Loading users...</div>
          ) : error && users.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <Users size={26} className="mx-auto text-destructive" />
              <p className="text-sm text-muted-foreground">{error}</p>
              <button onClick={() => loadUsers(1, false)} className="eh-btn-outline px-4 py-2 text-xs">
                Retry
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Users size={26} className="mx-auto text-muted-foreground" />
              <p className="text-sm text-muted-foreground">No matching users found.</p>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-5 py-3.5">User</th>
                  <th className="px-5 py-3.5">Role</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((u) => {
                  const isSelf = u.user_id === currentUser?.user_id;
                  return (
                    <tr key={u.user_id} className="hover:bg-muted/30">
                      <td className="px-5 py-3.5">
                        <p className="font-semibold">{u.name}</p>
                        <p className="text-xs text-muted-foreground">{u.email}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <select
                          disabled={isSelf}
                          value={u.role}
                          onChange={(e) => handleRoleChange(u.user_id, e.target.value)}
                          className="eh-input py-1 px-2 text-xs w-32"
                        >
                          <option value="STUDENT">STUDENT</option>
                          <option value="TEACHER">TEACHER</option>
                          <option value="ADMIN">ADMIN</option>
                        </select>
                        {u.role === 'TEACHER' && (
                          <button onClick={() => setEditing({ ...u, subjects: u.subjects || [] })} className="block mt-1.5 text-xs text-primary hover:underline text-left max-w-[14rem]">
                            {u.subjects?.length ? u.subjects.join(', ') : 'Any subject. Set subjects'}
                          </button>
                        )}
                        {u.teacher_request?.status === 'PENDING' && <span className="block mt-1.5 text-xs text-amber-600 dark:text-amber-400">Asked to teach</span>}
                      </td>
                      <td className="px-5 py-3.5">
                        {u.is_blocked ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-destructive/10 text-destructive border border-destructive/20">
                            Blocked
                          </span>
                        ) : (
                          <span className="eh-badge-emerald">Active</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {!isSelf && (
                          <div className="inline-flex items-center gap-2">
                            <button
                              onClick={() => handleToggleBlock(u)}
                              className="eh-btn-outline px-2.5 py-1.5 text-xs"
                            >
                              {u.is_blocked ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
                              {u.is_blocked ? 'Unblock' : 'Block'}
                            </button>
                            <button
                              onClick={() => handleDelete(u)}
                              className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                              title="Delete user"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {!loading && users.length > 0 && (
          <div className="flex flex-col items-center gap-2">
            {hasMore ? (
              <button
                onClick={() => loadUsers(page + 1, true)}
                disabled={loadingMore}
                className="eh-btn-outline px-5 py-2 text-xs"
              >
                {loadingMore ? 'Loading more...' : 'Load More Users'}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">You have reached the end of the list.</p>
            )}
          </div>
        )}
      </div>
      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader><DialogTitle className="font-heading text-lg font-bold">Subjects for {editing?.name}</DialogTitle></DialogHeader>
          {editing && <SubjectPicker value={editing.subjects} onChange={(subjects) => setEditing({ ...editing, subjects })} label="May create courses in" />}
          <p className="text-xs text-muted-foreground">With nothing selected, this teacher may use any subject.</p>
          <button onClick={saveSubjects} className="eh-btn-primary w-full py-2.5">Save</button>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
