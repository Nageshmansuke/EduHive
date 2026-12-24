import React, { useState, useEffect } from 'react';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import { ShieldCheck, Users, BookOpen, FileText, BarChart3 } from 'lucide-react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

export default function AdminAnalytics() {
  const [analytics, setAnalytics] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [aRes, lRes] = await Promise.all([
          axios.get(`${API_URL}/api/admin/analytics`, { withCredentials: true }),
          axios.get(`${API_URL}/api/admin/audit-logs`, { withCredentials: true })
        ]);
        setAnalytics(aRes.data);
        setAuditLogs(lRes.data || []);
      } catch (err) {
        console.error('Failed to load analytics:', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  if (loading) {
    return (
      <AppLayout title="Platform Analytics & Audit Logs">
        <div className="eh-panel h-64 animate-pulse bg-muted/40" />
      </AppLayout>
    );
  }

  return (
    <AppLayout title="Platform Analytics & Audit Logs" subtitle="System metrics and administrative action history">
      <div className="space-y-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Total Users</span>
              <Users size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{analytics?.users?.total ?? 0}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {analytics?.users?.students ?? 0} students · {analytics?.users?.teachers ?? 0} teachers
            </p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Courses</span>
              <BookOpen size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{analytics?.courses?.total ?? 0}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {analytics?.courses?.approved ?? 0} approved · {analytics?.courses?.pending ?? 0} pending
            </p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Study Notes</span>
              <FileText size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{analytics?.notes?.total ?? 0}</p>
            <p className="text-xs text-muted-foreground mt-1">{analytics?.messages?.total ?? 0} chat messages</p>
          </div>
          <div className="eh-panel p-5">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Polls & Boards</span>
              <BarChart3 size={16} className="text-primary" />
            </div>
            <p className="text-3xl font-heading font-bold mt-2">{analytics?.polls?.total ?? 0}</p>
            <p className="text-xs text-muted-foreground mt-1">{analytics?.whiteboards?.total ?? 0} whiteboards</p>
          </div>
        </div>

        <div className="eh-panel p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-primary" />
            <h2 className="eh-section-title">Administrative Audit Log</h2>
          </div>

          {auditLogs.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">No administrative actions logged yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="py-3 pr-4">Action</th>
                    <th className="py-3 pr-4">Actor</th>
                    <th className="py-3 pr-4">Target</th>
                    <th className="py-3">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {auditLogs.map((log) => (
                    <tr key={log.log_id}>
                      <td className="py-3 pr-4 font-semibold text-xs">{log.action}</td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">{log.actor_name}</td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">
                        {log.target_type} ({log.target_id})
                      </td>
                      <td className="py-3 text-xs text-muted-foreground">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
