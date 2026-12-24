import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';

const API_URL = process.env.REACT_APP_BACKEND_URL;

/** Teachers choose which of their courses something belongs to. Everyone else sees nothing. */
export default function CourseSelect({ value, onChange, required = true, className = 'eh-input' }) {
  const { user } = useAuth();
  const isTeacher = user?.role === 'TEACHER';
  const [courses, setCourses] = useState(null);

  useEffect(() => {
    if (!isTeacher) return undefined;
    let active = true;
    axios.get(`${API_URL}/api/courses?mine=true&limit=100`, { withCredentials: true })
      .then((res) => active && setCourses(res.data || []))
      .catch(() => active && setCourses([]));
    return () => { active = false; };
  }, [isTeacher]);

  if (!isTeacher) return null;
  if (courses?.length === 0 && required) {
    return (
      <p className="text-sm text-muted-foreground">
        You need a course first. <Link to="/teacher/courses" className="text-primary font-semibold hover:underline">Create one</Link>
      </p>
    );
  }
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} required={required} aria-label="Course" className={className}>
      <option value="">{required ? 'Choose a course...' : 'No course'}</option>
      {(courses || []).map((c) => <option key={c.course_id} value={c.course_id}>{c.title}</option>)}
    </select>
  );
}
