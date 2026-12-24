import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Plus, Edit3, Trash2, Users, ArrowRight, BookOpen } from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;
const DEFAULT_CATEGORIES = [
  'Programming',
  'Computer Science',
  'Data Science',
  'Mathematics',
  'Web Development',
  'Design',
  'Science',
  'Business',
  'General'
];

export default function TeacherCourses() {
  const { user } = useAuth();
  const [courses, setCourses] = useState([]);
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState(DEFAULT_CATEGORIES[0]);
  const [thumbnail, setThumbnail] = useState('');
  const [saving, setSaving] = useState(false);

  const loadMyCourses = async () => {
    setLoading(true);
    try {
      const [coursesRes, catsRes] = await Promise.allSettled([
        axios.get(`${API_URL}/api/courses?mine=true`, { withCredentials: true }),
        axios.get(`${API_URL}/api/courses/categories`, { withCredentials: true })
      ]);
      if (coursesRes.status === 'fulfilled') {
        setCourses(coursesRes.value.data || []);
      } else {
        toast.error('Failed to load your courses');
      }
      if (catsRes.status === 'fulfilled' && Array.isArray(catsRes.value.data) && catsRes.value.data.length > 0) {
        setCategories(catsRes.value.data);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMyCourses();
  }, []);

  // Teachers create courses in the subjects an admin approved. None set (older accounts) = any.
  const limited = user?.role === 'TEACHER' && user.subjects?.length > 0;
  const allowed = limited ? categories.filter((c) => user.subjects.includes(c)) : categories;
  const choices = category && !allowed.includes(category) && editingCourse ? [category, ...allowed] : allowed;

  const openCreate = () => {
    setEditingCourse(null);
    setTitle('');
    setDescription('');
    setCategory(allowed[0]);
    setThumbnail('');
    setModalOpen(true);
  };

  const openEdit = (course) => {
    setEditingCourse(course);
    setTitle(course.title);
    setDescription(course.description);
    setCategory(course.category || 'General');
    setThumbnail(course.thumbnail || '');
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingCourse) {
        await axios.patch(
          `${API_URL}/api/courses/${editingCourse.course_id}`,
          { title, description, category, thumbnail: thumbnail || undefined },
          { withCredentials: true }
        );
        toast.success('Course updated');
      } else {
        await axios.post(
          `${API_URL}/api/courses`,
          { title, description, category, thumbnail: thumbnail || undefined },
          { withCredentials: true }
        );
        toast.success('Course created and submitted for admin approval');
      }
      setModalOpen(false);
      loadMyCourses();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to save course');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (courseId) => {
    if (!window.confirm('Delete this course and all its materials?')) return;
    try {
      await axios.delete(`${API_URL}/api/courses/${courseId}`, { withCredentials: true });
      toast.success('Course deleted');
      loadMyCourses();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to delete course');
    }
  };

  return (
    <AppLayout
      title="My Courses"
      subtitle="Create, edit, and manage the courses you teach"
    >
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            {courses.length} {courses.length === 1 ? 'course' : 'courses'} owned by you
          </p>
          <button onClick={openCreate} className="eh-btn-primary px-4 py-2.5">
            <Plus size={16} /> Create Course
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2].map((i) => (
              <div key={i} className="eh-panel h-56 animate-pulse bg-muted/40" />
            ))}
          </div>
        ) : courses.length === 0 ? (
          <div className="eh-panel p-12 text-center space-y-3">
            <BookOpen size={28} className="mx-auto text-muted-foreground" />
            <h3 className="font-heading font-semibold text-base">No courses yet</h3>
            <p className="text-sm text-muted-foreground">Create your first course and submit it for admin approval.</p>
            <button onClick={openCreate} className="eh-btn-primary px-4 py-2 inline-flex">
              Create Course
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {courses.map((c) => (
              <div key={c.course_id} className="eh-panel p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="eh-badge-slate">{c.category}</span>
                    <span className={
                      c.status === 'APPROVED'
                        ? 'eh-badge-emerald'
                        : c.status === 'REJECTED'
                        ? 'bg-destructive/10 text-destructive border border-destructive/20 px-2.5 py-0.5 rounded-full text-xs font-semibold'
                        : 'eh-badge-cobalt'
                    }>
                      {c.status}
                    </span>
                  </div>
                  <h3 className="font-heading font-bold text-lg">{c.title}</h3>
                  <p className="text-sm text-muted-foreground line-clamp-2">{c.description}</p>
                </div>

                <div className="pt-4 border-t border-border flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Users size={13} /> {c.enrolled_students || 0} enrolled
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => openEdit(c)}
                      className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
                      title="Edit course"
                    >
                      <Edit3 size={15} />
                    </button>
                    <button
                      onClick={() => handleDelete(c.course_id)}
                      className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      title="Delete course"
                    >
                      <Trash2 size={15} />
                    </button>
                    <Link to={`/courses/${c.course_id}`} className="eh-btn-outline px-3 py-1.5 text-xs">
                      Materials <ArrowRight size={12} />
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-bold">
              {editingCourse ? 'Edit Course' : 'Create New Course'}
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
                placeholder="e.g. Operating Systems Fundamentals"
                className="eh-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Category
              </label>
              <select
                required
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="eh-input"
              >
                {choices.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
              {limited && <p className="text-xs text-muted-foreground mt-1.5">These are the subjects you are approved to teach. An admin can add more.</p>}
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Description
              </label>
              <textarea
                rows={3}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What will students learn in this course?"
                className="eh-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Thumbnail URL (optional)
              </label>
              <input
                type="url"
                value={thumbnail}
                onChange={(e) => setThumbnail(e.target.value)}
                placeholder="https://..."
                className="eh-input"
              />
            </div>
            <button type="submit" disabled={saving} className="eh-btn-primary w-full py-2.5">
              {saving ? 'Saving...' : editingCourse ? 'Save Changes' : 'Submit Course'}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
