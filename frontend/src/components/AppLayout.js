import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { Sheet, SheetContent } from './ui/sheet';
import ThemeToggle from './ThemeToggle';
import {
  LayoutDashboard,
  BookOpen,
  Trophy,
  Video,
  Brain,
  BarChart3,
  Users,
  CheckCircle,
  LogOut,
  Menu,
  PenTool,
  FileText,
  TrendingUp,
  Sparkles,
  LineChart,
  UserCircle,
  GraduationCap,
  ChevronRight
} from 'lucide-react';

const NavGroup = ({ title, items, location, onNavigate, testIdPrefix }) => {
  if (!items.length) return null;
  return (
    <div className="mb-5">
      {title && (
        <div className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </div>
      )}
      <div className="space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
          return (
            <Link
              key={item.path}
              to={item.path}
              onClick={onNavigate}
              data-testid={`${testIdPrefix}-${item.label.toLowerCase().replace(/\s/g, '-')}`}
              className={`group flex items-center justify-between px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-foreground text-background font-semibold'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
              }`}
            >
              <div className="flex items-center gap-2.5 truncate">
                <Icon size={16} strokeWidth={isActive ? 2.2 : 1.75} className="shrink-0" />
                <span className="truncate">{item.label}</span>
              </div>
              {item.isLive && (
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
};

export const AppLayout = ({ children, title, subtitle }) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { socket } = useSocket();
  const navigate = useNavigate();

  // A friend started a call: say so on whatever page this person is on.
  useEffect(() => {
    if (!socket) return undefined;
    const onCall = ({ group_id, group_name, session_id, by }) => toast(`${by} started a study call in ${group_name}`, {
      id: `call-${session_id}`, duration: 20_000,
      action: { label: 'Join', onClick: () => navigate(`/video-classroom?session=${session_id}&group=${group_id}`) }
    });
    socket.on('group_call_started', onCall);
    return () => socket.off('group_call_started', onCall);
  }, [socket, navigate]);

  const isStudent = user?.role === 'STUDENT';
  const isTeacher = user?.role === 'TEACHER';
  const isAdmin = user?.role === 'ADMIN';

  const getNavGroups = () => {
    if (isAdmin) {
      return [
        {
          title: 'Administration',
          items: [
            { path: '/dashboard', label: 'Overview', icon: LayoutDashboard },
            { path: '/admin/users', label: 'User Management', icon: Users },
            { path: '/admin/approvals', label: 'Approvals', icon: CheckCircle },
            { path: '/admin/analytics', label: 'Analytics & Audit', icon: LineChart }
          ]
        },
        {
          title: 'Platform',
          items: [
            { path: '/courses', label: 'Courses', icon: BookOpen },
            { path: '/video-classroom', label: 'Live Classrooms', icon: Video, isLive: true },
            { path: '/whiteboard', label: 'Whiteboard', icon: PenTool },
            { path: '/notes', label: 'Study Notes', icon: FileText },
            { path: '/polls', label: 'Polls', icon: BarChart3 },
            { path: '/leaderboard', label: 'Leaderboard', icon: Trophy }
          ]
        },
        {
          title: 'AI & Account',
          items: [
            { path: '/ai-assistant', label: 'AI Assistant', icon: Brain },
            { path: '/summary', label: 'PDF Summary', icon: Sparkles },
            { path: '/profile', label: 'Profile', icon: UserCircle }
          ]
        }
      ];
    }

    if (isTeacher) {
      return [
        {
          title: 'Teaching',
          items: [
            { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
            { path: '/teacher/courses', label: 'My Courses', icon: GraduationCap }
          ]
        },
        {
          title: 'Live & Resources',
          items: [
            { path: '/video-classroom', label: 'Live Classrooms', icon: Video, isLive: true },
            { path: '/whiteboard', label: 'Whiteboard', icon: PenTool },
            { path: '/notes', label: 'Teacher Notes', icon: FileText },
            { path: '/polls', label: 'Teacher Polls', icon: BarChart3 }
          ]
        },
        {
          title: 'AI & Account',
          items: [
            { path: '/ai-assistant', label: 'AI Assistant', icon: Brain },
            { path: '/summary', label: 'PDF Summary', icon: Sparkles },
            { path: '/profile', label: 'Profile', icon: UserCircle }
          ]
        }
      ];
    }

    return [
      {
        title: 'Learning',
        items: [
          { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
          { path: '/courses', label: 'Courses', icon: BookOpen },
          { path: '/progress', label: 'Progress', icon: TrendingUp },
          { path: '/leaderboard', label: 'Leaderboard', icon: Trophy }
        ]
      },
      {
        title: 'Study Together',
        items: [
          { path: '/groups', label: 'Group Study', icon: Users },
          { path: '/video-classroom', label: 'Live & Study Rooms', icon: Video, isLive: true },
          { path: '/whiteboard', label: 'Whiteboard', icon: PenTool },
          { path: '/notes', label: 'Study Notes', icon: FileText },
          { path: '/polls', label: 'Polls', icon: BarChart3 }
        ]
      },
      {
        title: 'AI Tools & Account',
        items: [
          { path: '/ai-assistant', label: 'AI Assistant', icon: Brain },
          { path: '/summary', label: 'PDF Summary', icon: Sparkles },
          { path: '/profile', label: 'Profile', icon: UserCircle }
        ]
      }
    ];
  };

  const navGroups = getNavGroups();

  const SidebarContent = ({ onNavigate, testIdPrefix = 'nav' }) => (
    <div className="flex flex-col h-full bg-card">
      <div className="px-5 h-16 flex items-center justify-between border-b border-border">
        <Link to="/dashboard" onClick={onNavigate} className="flex items-center gap-2.5 group">
          <div className="w-8 h-8 rounded-lg bg-foreground text-background flex items-center justify-center font-heading font-bold text-sm">
            EH
          </div>
          <span className="font-heading font-bold text-lg tracking-tight text-foreground">
            EduHive
          </span>
        </Link>
        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
          {user?.role}
        </span>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-5">
        {navGroups.map((group) => (
          <NavGroup
            key={group.title}
            title={group.title}
            items={group.items}
            location={location}
            onNavigate={onNavigate}
            testIdPrefix={testIdPrefix}
          />
        ))}
      </nav>

      <div className="p-3 border-t border-border space-y-2">
        <Link
          to="/profile"
          onClick={onNavigate}
          className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-muted/70 transition-colors"
        >
          <img
            src={
              user?.picture
                ? user.picture.startsWith('/uploads/')
                  ? `${process.env.REACT_APP_BACKEND_URL}${user.picture}`
                  : user.picture
                : `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(user?.name || 'user')}`
            }
            alt={user?.name}
            className="w-9 h-9 rounded-full object-cover border border-border bg-muted"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground truncate">{user?.name}</p>
            <p className="text-xs text-muted-foreground truncate">
              {isStudent ? `${user?.points || 0} pts · ${user?.tier || 'BRONZE'}` : user?.email}
            </p>
          </div>
          <ChevronRight size={14} className="text-muted-foreground shrink-0" />
        </Link>
        <button
          onClick={logout}
          data-testid="logout-btn"
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
        >
          <LogOut size={16} />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background flex">
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-border bg-card z-30">
        <SidebarContent testIdPrefix="nav" />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="p-0 w-72">
          <SidebarContent onNavigate={() => setMobileOpen(false)} testIdPrefix="mobile-nav" />
        </SheetContent>
      </Sheet>

      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 bg-card/90 backdrop-blur-md border-b border-border px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>
            <div className="min-w-0">
              {title && (
                <h1 className="text-base sm:text-lg font-heading font-bold text-foreground truncate">
                  {title}
                </h1>
              )}
              {subtitle && (
                <p className="text-xs text-muted-foreground truncate hidden sm:block">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link
              to="/profile"
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted/60 text-xs font-medium text-foreground transition-colors"
            >
              <UserCircle size={15} className="text-muted-foreground" />
              <span>{user?.name?.split(' ')[0]}</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 max-w-7xl w-full mx-auto">
          {user?.teacher_request === 'PENDING' && (
            <p className="eh-panel p-4 mb-6 text-sm" role="status" data-testid="teacher-pending">
              Your teacher account is waiting for admin approval. You can use EduHive as a student until then.
            </p>
          )}
          {children}
        </main>
      </div>
    </div>
  );
};

export default AppLayout;
