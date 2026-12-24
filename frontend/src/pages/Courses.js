import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import { BookOpen, Search, Users, CheckCircle2, ArrowRight } from 'lucide-react';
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

export default function Courses() {
  const { user } = useAuth();
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [tab, setTab] = useState('ALL');
  const [enrollingId, setEnrollingId] = useState(null);

  const fetchCourses = async (targetPage = 1, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await axios.get(`${API_URL}/api/courses`, {
        params: { page: targetPage, limit: PAGE_SIZE },
        withCredentials: true
      });
      const incoming = Array.isArray(res.data) ? res.data : [];
      setCourses((prev) => (append ? mergeUniqueById(prev, incoming, 'course_id') : incoming));
      setPage(targetPage);
      setHasMore(res.headers['x-has-more'] === 'true');
    } catch (err) {
      console.error('Failed to load courses:', err);
      const msg = err.response?.data?.error || 'Failed to load courses';
      setError(msg);
      if (append) toast.error(msg);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCourses(1, false);
    }, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [tab, category, search]);

  const categories = useMemo(() => {
    const set = new Set(courses.map((c) => c.category || 'General'));
    return ['ALL', ...Array.from(set)];
  }, [courses]);

  const filtered = useMemo(() => {
    return courses.filter((c) => {
      const matchesTab =
        tab === 'ALL' ||
        (tab === 'ENROLLED' && c.is_enrolled) ||
        (tab === 'AVAILABLE' && !c.is_enrolled);
      const matchesCat = category === 'ALL' || (c.category || 'General') === category;
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        c.title?.toLowerCase().includes(q) ||
        c.description?.toLowerCase().includes(q) ||
        c.instructor_name?.toLowerCase().includes(q);
      return matchesTab && matchesCat && matchesSearch;
    });
  }, [courses, tab, category, search]);

  const handleEnroll = async (e, courseId) => {
    e.preventDefault();
    e.stopPropagation();
    setEnrollingId(courseId);
    try {
      await axios.post(`${API_URL}/api/courses/${courseId}/enroll`, {}, { withCredentials: true });
      toast.success('Enrolled in course');
      await fetchCourses();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to enroll');
    } finally {
      setEnrollingId(null);
    }
  };

  return (
    <AppLayout
      title="Courses"
      subtitle="Browse approved courses, enroll, and access structured learning materials"
    >
      <div className="space-y-6">
        {/* Controls */}
        <div className="eh-panel p-4 flex flex-col md:flex-row gap-4 items-stretch md:items-center justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {user?.role === 'STUDENT' && (
              <>
                {[
                  { id: 'ALL', label: 'All Courses' },
                  { id: 'ENROLLED', label: 'Enrolled' },
                  { id: 'AVAILABLE', label: 'Available' }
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
              </>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-3 flex-1 md:max-w-xl">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search courses, topics, or teachers..."
                className="eh-input pl-9"
              />
            </div>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="eh-input sm:w-44"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'ALL' ? 'All Categories' : cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Grid */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div key={i} className="eh-panel h-72 animate-pulse bg-muted/40" />
            ))}
          </div>
        ) : error && courses.length === 0 ? (
          <div className="eh-panel p-12 text-center space-y-3">
            <BookOpen size={28} className="mx-auto text-destructive" />
            <h3 className="font-heading font-semibold text-base">Failed to load courses</h3>
            <p className="text-sm text-muted-foreground">{error}</p>
            <button onClick={() => fetchCourses(1, false)} className="eh-btn-outline px-4 py-2 text-xs">
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="eh-panel p-12 text-center space-y-2">
            <BookOpen size={28} className="mx-auto text-muted-foreground" />
            <h3 className="font-heading font-semibold text-base">No courses found</h3>
            <p className="text-sm text-muted-foreground">Try adjusting your search or category filter.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {filtered.map((course) => (
              <div key={course.course_id} className="eh-panel overflow-hidden flex flex-col justify-between group hover:border-foreground/30 transition-colors">
                <div>
                  <div className="aspect-[16/9] bg-muted overflow-hidden relative">
                    <img
                      src={course.thumbnail || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800'}
                      alt={course.title}
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    />
                    <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-card/90 backdrop-blur-sm border border-border">
                      {course.category || 'General'}
                    </span>
                    {course.is_enrolled && (
                      <span className="absolute top-3 right-3 eh-badge-emerald bg-card/95">
                        <CheckCircle2 size={12} /> Enrolled
                      </span>
                    )}
                  </div>
                  <div className="p-5 space-y-2">
                    <h3 className="font-heading font-bold text-lg line-clamp-1">{course.title}</h3>
                    <p className="text-sm text-muted-foreground line-clamp-2 leading-relaxed">
                      {course.description}
                    </p>
                  </div>
                </div>

                <div className="px-5 pb-5 pt-3 border-t border-border flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{course.instructor_name || 'Instructor'}</p>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                      <Users size={12} /> {course.enrolled_students || 0} enrolled
                    </p>
                  </div>

                  {user?.role === 'STUDENT' && !course.is_enrolled ? (
                    <button
                      onClick={(e) => handleEnroll(e, course.course_id)}
                      disabled={enrollingId === course.course_id}
                      className="eh-btn-primary px-3.5 py-2 text-xs shrink-0"
                    >
                      {enrollingId === course.course_id ? 'Enrolling...' : 'Enroll'}
                    </button>
                  ) : (
                    <Link
                      to={`/courses/${course.course_id}`}
                      className="eh-btn-outline px-3.5 py-2 text-xs shrink-0"
                    >
                      Open <ArrowRight size={13} />
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && courses.length > 0 && (
          <div className="flex flex-col items-center gap-2 pt-2">
            {hasMore ? (
              <button
                onClick={() => fetchCourses(page + 1, true)}
                disabled={loadingMore}
                className="eh-btn-outline px-5 py-2 text-xs"
              >
                {loadingMore ? 'Loading more...' : 'Load More Courses'}
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">You have reached the end of the list.</p>
            )}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
