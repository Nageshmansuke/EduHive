import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  FileText,
  Video,
  FileCode,
  Upload,
  Trash2,
  ExternalLink,
  Users
} from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;

export default function CourseDetail() {
  const { course_id } = useParams();
  const { user } = useAuth();
  const [course, setCourse] = useState(null);
  const [contents, setContents] = useState([]);
  const [completedIds, setCompletedIds] = useState(new Set());
  const [enrolled, setEnrolled] = useState(false);
  const [loading, setLoading] = useState(true);

  const [showUpload, setShowUpload] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState('PDF');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [courseRes, contentRes] = await Promise.all([
        axios.get(`${API_URL}/api/courses/${course_id}`, { withCredentials: true }),
        axios.get(`${API_URL}/api/content/${course_id}`, { withCredentials: true }).catch((err) => {
          if (err.response?.status === 403) return { data: [] };
          throw err;
        })
      ]);
      setCourse(courseRes.data);
      setContents(contentRes.data || []);

      if (user?.role === 'STUDENT') {
        const [enrolledRes, progressRes] = await Promise.all([
          axios.get(`${API_URL}/api/courses/enrolled/mine`, { withCredentials: true }),
          axios.get(`${API_URL}/api/progress/user/${user.user_id}`, { withCredentials: true })
        ]);
        setEnrolled((enrolledRes.data || []).some((c) => c.course_id === course_id));
        const done = new Set((progressRes.data?.content_completed || []).map((c) => c.content_id));
        setCompletedIds(done);
      }
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to load course');
    } finally {
      setLoading(false);
    }
  }, [course_id, user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleEnroll = async () => {
    try {
      await axios.post(`${API_URL}/api/courses/${course_id}/enroll`, {}, { withCredentials: true });
      setEnrolled(true);
      toast.success('Successfully enrolled');
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to enroll');
    }
  };

  const handleMarkComplete = async (contentId) => {
    try {
      await axios.post(
        `${API_URL}/api/progress/track/content`,
        { content_id: contentId, time_spent: 15 },
        { withCredentials: true }
      );
      setCompletedIds((prev) => new Set([...prev, contentId]));
      toast.success('Lesson marked as completed');
    } catch (err) {
      toast.error('Failed to update progress');
    }
  };

  const handleUploadContent = async (e) => {
    e.preventDefault();
    if (!file) {
      toast.error('Please select a file');
      return;
    }
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('course_id', course_id);
      formData.append('title', title);
      formData.append('description', description);
      formData.append('type', type);
      formData.append('file', file);

      await axios.post(`${API_URL}/api/content`, formData, {
        withCredentials: true,
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      toast.success(user?.role === 'ADMIN' ? 'Learning material uploaded' : 'Material uploaded. Students will see it after an admin approves it.');
      setTitle('');
      setDescription('');
      setFile(null);
      setShowUpload(false);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteContent = async (contentId) => {
    if (!window.confirm('Delete this learning material?')) return;
    try {
      await axios.delete(`${API_URL}/api/content/${contentId}`, { withCredentials: true });
      toast.success('Material deleted');
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete');
    }
  };

  const canManage = user?.role === 'ADMIN' || course?.instructor_id === user?.user_id;
  const completedCount = contents.filter((c) => completedIds.has(c.content_id)).length;
  const pct = contents.length ? Math.round((completedCount / contents.length) * 100) : 0;

  if (loading) {
    return (
      <AppLayout title="Course Details">
        <div className="eh-panel p-12 animate-pulse h-64 bg-muted/40" />
      </AppLayout>
    );
  }

  if (!course) {
    return (
      <AppLayout title="Course Not Found">
        <div className="eh-panel p-10 text-center space-y-3">
          <p className="text-muted-foreground">This course is unavailable or does not exist.</p>
          <Link to={user?.role === 'TEACHER' ? '/teacher/courses' : '/courses'} className="eh-btn-outline px-4 py-2 inline-flex">Back to Courses</Link>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout title={course.title} subtitle={`Taught by ${course.instructor_name} · ${course.category}`}>
      <div className="space-y-6">
        <Link to={user?.role === 'TEACHER' ? '/teacher/courses' : '/courses'} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft size={15} /> Back to courses
        </Link>

        <div className="eh-panel p-6 sm:p-8 flex flex-col lg:flex-row gap-6 justify-between items-start">
          <div className="space-y-3 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eh-badge-cobalt">{course.category}</span>
              <span className={course.status === 'APPROVED' ? 'eh-badge-emerald' : 'eh-badge-slate'}>
                {course.status}
              </span>
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                <Users size={13} /> {course.enrolled_students || 0} students enrolled
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-heading font-bold">{course.title}</h2>
            <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">{course.description}</p>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col gap-3 shrink-0 w-full lg:w-64">
            {user?.role === 'STUDENT' && (
              enrolled ? (
                <div className="p-4 rounded-xl bg-muted/60 border border-border space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>Course Progress</span>
                    <span>{pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-border overflow-hidden">
                    <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {completedCount} of {contents.length} lessons completed
                  </p>
                </div>
              ) : (
                <button onClick={handleEnroll} className="eh-btn-primary px-5 py-3 w-full">
                  Enroll in Course
                </button>
              )
            )}

            {canManage && (
              <button onClick={() => setShowUpload(!showUpload)} className="eh-btn-primary px-4 py-2.5 w-full">
                <Upload size={16} />
                {showUpload ? 'Cancel Upload' : 'Add Lesson Material'}
              </button>
            )}
          </div>
        </div>

        {showUpload && canManage && (
          <form onSubmit={handleUploadContent} className="eh-panel p-6 space-y-4">
            <h3 className="eh-section-title">Upload Lesson Material</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Lesson Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Week 1 Lecture Notes"
                  className="eh-input"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Material Type
                </label>
                <select value={type} onChange={(e) => setType(e.target.value)} className="eh-input">
                  <option value="PDF">PDF Document</option>
                  <option value="VIDEO">Video Lecture</option>
                  <option value="MARKDOWN">Markdown Notes</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Description
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief overview of this lesson..."
                className="eh-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                File
              </label>
              <input
                type="file"
                required
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="eh-input"
              />
            </div>
            <button type="submit" disabled={uploading} className="eh-btn-primary px-5 py-2.5">
              {uploading ? 'Uploading...' : 'Upload Material'}
            </button>
          </form>
        )}

        {/* Lessons List */}
        <div className="eh-panel p-6 space-y-4">
          <h3 className="eh-section-title">Course Content ({contents.length})</h3>
          {contents.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">No materials have been uploaded to this course yet.</p>
          ) : (
            <div className="divide-y divide-border">
              {contents.map((item, idx) => {
                const isDone = completedIds.has(item.content_id);
                const Icon = item.type === 'VIDEO' ? Video : item.type === 'MARKDOWN' ? FileCode : FileText;
                const fileHref = item.file_url?.startsWith('http') ? item.file_url : `${API_URL}${item.file_url}`;

                return (
                  <div key={item.content_id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-muted flex items-center justify-center shrink-0 mt-0.5">
                        <Icon size={17} className="text-primary" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-muted-foreground">#{idx + 1}</span>
                          <h4 className="font-heading font-semibold text-sm">{item.title}</h4>
                          <span className="eh-badge-slate text-[10px]">{item.type}</span>
                          {canManage && item.status !== 'APPROVED' && (
                            <span className="eh-badge-cobalt text-[10px]">{item.status}</span>
                          )}
                        </div>
                        {item.description && (
                          <p className="text-xs text-muted-foreground mt-1">{item.description}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.file_url && (
                        <a
                          href={fileHref}
                          target="_blank"
                          rel="noreferrer"
                          className="eh-btn-outline px-3 py-1.5 text-xs"
                        >
                          Open <ExternalLink size={12} />
                        </a>
                      )}
                      {user?.role === 'STUDENT' && enrolled && (
                        <button
                          onClick={() => handleMarkComplete(item.content_id)}
                          disabled={isDone}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                            isDone
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20'
                              : 'bg-background hover:bg-muted border-border text-foreground'
                          }`}
                        >
                          {isDone ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                          {isDone ? 'Completed' : 'Mark Complete'}
                        </button>
                      )}
                      {canManage && (
                        <button
                          onClick={() => handleDeleteContent(item.content_id)}
                          className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          title="Delete material"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
