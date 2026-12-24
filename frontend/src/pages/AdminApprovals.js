import React, { useState, useEffect } from 'react';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import FileLink from '../components/FileLink';
import { CheckCircle, XCircle, Trash2, BookOpen, FileText, BarChart3, FileCheck, ExternalLink, GraduationCap } from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;

export default function AdminApprovals() {
  const [courses, setCourses] = useState([]);
  const [lessons, setLessons] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [notes, setNotes] = useState([]);
  const [polls, setPolls] = useState([]);
  const [tab, setTab] = useState('COURSES');
  const [loading, setLoading] = useState(true);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cRes, lRes, tRes, nRes, pRes] = await Promise.all([
        axios.get(`${API_URL}/api/courses`, { withCredentials: true }),
        axios.get(`${API_URL}/api/content/pending`, { withCredentials: true }),
        axios.get(`${API_URL}/api/admin/teacher-requests`, { withCredentials: true }),
        axios.get(`${API_URL}/api/notes?public_only=true`, { withCredentials: true }),
        axios.get(`${API_URL}/api/polls`, { withCredentials: true })
      ]);
      setCourses(cRes.data || []);
      setLessons(lRes.data || []);
      setTeachers(tRes.data || []);
      setNotes(nRes.data || []);
      setPolls(pRes.data || []);
    } catch (err) {
      toast.error('Failed to load moderation queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const updateCourseStatus = async (courseId, status) => {
    try {
      await axios.patch(`${API_URL}/api/courses/${courseId}/status`, { status }, { withCredentials: true });
      toast.success(`Course ${status.toLowerCase()}`);
      loadAll();
    } catch (err) {
      toast.error('Failed to update course status');
    }
  };

  const decideTeacher = async (person, decision) => {
    try {
      await axios.patch(`${API_URL}/api/admin/teacher-requests/${person.user_id}`, { decision }, { withCredentials: true });
      toast.success(decision === 'APPROVED' ? `${person.name} is now a teacher` : 'Request rejected');
      setTeachers((prev) => prev.filter((t) => t.user_id !== person.user_id));
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update the request');
    }
  };

  const updateLessonStatus = async (contentId, status) => {
    try {
      await axios.patch(`${API_URL}/api/content/${contentId}/status`, { status }, { withCredentials: true });
      toast.success(`Lesson ${status.toLowerCase()}`);
      setLessons((prev) => prev.filter((l) => l.content_id !== contentId));
    } catch (err) {
      toast.error('Failed to update lesson status');
    }
  };

  const deleteCourse = async (courseId) => {
    if (!window.confirm('Delete this course permanently?')) return;
    try {
      await axios.delete(`${API_URL}/api/courses/${courseId}`, { withCredentials: true });
      toast.success('Course deleted');
      loadAll();
    } catch (err) {
      toast.error('Failed to delete course');
    }
  };

  const deletePublicNote = async (noteId) => {
    if (!window.confirm('Remove this public note as moderator?')) return;
    try {
      await axios.delete(`${API_URL}/api/admin/notes/${noteId}`, { withCredentials: true });
      toast.success('Note removed');
      loadAll();
    } catch (err) {
      toast.error('Failed to remove note');
    }
  };

  const deletePoll = async (pollId) => {
    if (!window.confirm('Remove this poll as moderator?')) return;
    try {
      await axios.delete(`${API_URL}/api/admin/polls/${pollId}`, { withCredentials: true });
      toast.success('Poll removed');
      loadAll();
    } catch (err) {
      toast.error('Failed to remove poll');
    }
  };

  return (
    <AppLayout
      title="Course Approvals & Content Moderation"
      subtitle="Review teacher requests, courses and lessons, and moderate public study notes and polls"
    >
      <div className="space-y-6">
        <div className="eh-panel p-4 flex flex-wrap gap-2">
          {[
            { id: 'COURSES', label: `Courses (${courses.length})`, icon: BookOpen },
            { id: 'TEACHERS', label: `Teacher requests (${teachers.length})`, icon: GraduationCap },
            { id: 'LESSONS', label: `Lessons waiting (${lessons.length})`, icon: FileCheck },
            { id: 'NOTES', label: `Public Notes (${notes.length})`, icon: FileText },
            { id: 'POLLS', label: `Polls (${polls.length})`, icon: BarChart3 }
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors ${
                  tab === t.id
                    ? 'bg-foreground text-background'
                    : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon size={14} /> {t.label}
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="eh-panel p-8 text-sm text-muted-foreground">Loading queue...</div>
        ) : tab === 'COURSES' ? (
          <div className="space-y-3">
            {courses.map((c) => (
              <div key={c.course_id} className="eh-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className={
                      c.status === 'APPROVED'
                        ? 'eh-badge-emerald'
                        : c.status === 'REJECTED'
                        ? 'bg-destructive/10 text-destructive border border-destructive/20 px-2.5 py-0.5 rounded-full text-xs font-semibold'
                        : 'eh-badge-cobalt'
                    }>
                      {c.status}
                    </span>
                    <span className="eh-badge-slate">{c.category}</span>
                  </div>
                  <h3 className="font-heading font-bold text-base">{c.title}</h3>
                  <p className="text-xs text-muted-foreground">Instructor: {c.instructor_name}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {c.status !== 'APPROVED' && (
                    <button onClick={() => updateCourseStatus(c.course_id, 'APPROVED')} className="eh-btn-primary px-3 py-1.5 text-xs">
                      <CheckCircle size={14} /> Approve
                    </button>
                  )}
                  {c.status !== 'REJECTED' && (
                    <button onClick={() => updateCourseStatus(c.course_id, 'REJECTED')} className="eh-btn-outline px-3 py-1.5 text-xs">
                      <XCircle size={14} /> Reject
                    </button>
                  )}
                  <button onClick={() => deleteCourse(c.course_id)} className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : tab === 'TEACHERS' ? (
          <div className="space-y-3">
            {teachers.length === 0 && <div className="eh-panel p-8 text-sm text-muted-foreground">No teacher requests are waiting.</div>}
            {teachers.map((t) => (
              <div key={t.user_id} className="eh-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-heading font-semibold text-sm">{t.name}</p>
                  <p className="text-xs text-muted-foreground mt-1 break-words">{t.email} · wants to teach {t.teacher_request.subjects.join(', ')}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={() => decideTeacher(t, 'APPROVED')} className="eh-btn-primary px-3 py-1.5 text-xs"><CheckCircle size={14} /> Approve</button>
                  <button onClick={() => decideTeacher(t, 'REJECTED')} className="eh-btn-outline px-3 py-1.5 text-xs"><XCircle size={14} /> Reject</button>
                </div>
              </div>
            ))}
          </div>
        ) : tab === 'LESSONS' ? (
          <div className="space-y-3">
            {lessons.length === 0 && <div className="eh-panel p-8 text-sm text-muted-foreground">No lessons are waiting for approval.</div>}
            {lessons.map((l) => (
              <div key={l.content_id} className="eh-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="eh-badge-slate text-[10px] mr-2">{l.type}</span>
                  <span className="font-heading font-semibold text-sm">{l.title}</span>
                  <p className="text-xs text-muted-foreground mt-1">{l.course_title} · {l.instructor_name}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <FileLink url={l.file_url} className="eh-btn-outline px-3 py-1.5 text-xs">
                    Open <ExternalLink size={12} />
                  </FileLink>
                  <button onClick={() => updateLessonStatus(l.content_id, 'APPROVED')} className="eh-btn-primary px-3 py-1.5 text-xs">
                    <CheckCircle size={14} /> Approve
                  </button>
                  <button onClick={() => updateLessonStatus(l.content_id, 'REJECTED')} className="eh-btn-outline px-3 py-1.5 text-xs">
                    <XCircle size={14} /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : tab === 'NOTES' ? (
          <div className="space-y-3">
            {notes.map((n) => (
              <div key={n.note_id} className="eh-panel p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="font-heading font-semibold text-sm truncate">{n.title}</h3>
                  <p className="text-xs text-muted-foreground">By {n.user_name}</p>
                </div>
                <button onClick={() => deletePublicNote(n.note_id)} className="eh-btn-outline px-3 py-1.5 text-xs text-destructive">
                  <Trash2 size={14} /> Remove
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {polls.map((p) => (
              <div key={p.poll_id} className="eh-panel p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="eh-badge-slate text-[10px] mr-2">{p.poll_type}</span>
                  <span className="font-heading font-semibold text-sm">{p.question}</span>
                  <p className="text-xs text-muted-foreground mt-1">By {p.created_by_name}</p>
                </div>
                <button onClick={() => deletePoll(p.poll_id)} className="eh-btn-outline px-3 py-1.5 text-xs text-destructive">
                  <Trash2 size={14} /> Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
