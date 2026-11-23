import React from 'react';
import {
  Search, Bell, UploadCloud, GitCompare, UserCheck, ChevronDown, Command, Plus, ShieldCheck,
} from 'lucide-react';
import { User, NotificationItem } from '../types';

interface NavbarProps {
  user: User | null;
  onSwitchRole: (role: 'Admin' | 'Finance Reviewer' | 'Auditor') => void;
  onNavigate: (view: string) => void;
  notifications: NotificationItem[];
  onOpenNotifications: () => void;
  onBatchReconcile: () => void;
  onOpenGlobalSearch: () => void;
  isReconciling: boolean;
  collapsed: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  user, onSwitchRole, onNavigate, notifications, onOpenNotifications, onBatchReconcile,
  onOpenGlobalSearch, isReconciling, collapsed,
}) => {
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <header className={`fixed top-0 right-0 h-16 z-20 transition-all duration-300 bg-bg/90 backdrop-blur-md border-b border-slate-800/80 px-4 sm:px-6 flex items-center justify-between gap-4 ${collapsed ? 'left-20' : 'left-64'}`}>
      {/* Left: Global Search */}
      <div className="flex items-center gap-3 flex-1">
        <button
          onClick={onOpenGlobalSearch}
          className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[#111827] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-slate-200 transition-all min-w-[260px] text-left"
          title="Global search (Ctrl+K)"
        >
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="text-slate-300">Search invoices, POs, reconciliations</span>
          <kbd className="ml-auto text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded border border-slate-700 font-mono">
            Ctrl K
          </kbd>
        </button>

        <button
          onClick={() => onNavigate('upload')}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md shadow-indigo-600/25 hover:from-indigo-500 hover:to-purple-500 active:scale-98 transition-all"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Upload Invoice</span>
        </button>
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Quick Batch Reconcile */}
        <button
          onClick={onBatchReconcile}
          disabled={isReconciling}
          className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-500/10 text-indigo-400 border border-indigo-500/30 hover:bg-indigo-500/20 active:scale-98 transition-all disabled:opacity-50"
          title="Run Auto-Reconcile (Cmd/Ctrl+R on reconciliation view)"
        >
          <GitCompare className={`w-3.5 h-3.5 ${isReconciling ? 'animate-spin' : ''}`} />
          {isReconciling ? 'Running Matching...' : 'Run Auto-Reconcile'}
        </button>

        {/* Role Switcher */}
        <div className="relative">
          <button
            id="role-switcher-trigger"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-700 transition-colors"
            title="Switch operational role"
          >
            <UserCheck className="w-3.5 h-3.5 text-indigo-400" />
            <span className="hidden md:inline text-slate-400">Role:</span>
            <span className="font-semibold text-white">{user?.role || 'Reviewer'}</span>
            <ChevronDown className="w-3 h-3 text-slate-500" />
          </button>

          <div id="role-switcher-menu" className="absolute right-0 mt-2 w-56 py-2 bg-slate-900 border border-slate-800 rounded-xl shadow-2xl opacity-0 invisible pointer-events-none z-40 transition-all" aria-hidden="true">
            <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">Quick Switch Role</div>
            {([
              { role: 'Admin' as const, name: 'Swapnil (Admin)', badge: 'Full Access', tone: 'bg-violet-500/20 text-violet-300' },
              { role: 'Finance Reviewer' as const, name: 'Sujal Keshri (Reviewer)', badge: 'Exceptions', tone: 'bg-blue-500/20 text-blue-300' },
              { role: 'Auditor' as const, name: 'Arjun (Auditor)', badge: 'Compliance & Logs', tone: 'bg-emerald-500/20 text-emerald-300' },
            ]).map((opt) => (
              <button
                key={opt.role}
                onClick={() => onSwitchRole(opt.role)}
                className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between hover:bg-slate-800/60 ${user?.role === opt.role ? 'text-indigo-400 font-bold bg-indigo-500/10' : 'text-slate-300'}`}
              >
                <span>{opt.name}</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded ${opt.tone}`}>{opt.badge}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Notifications Bell */}
        <button
          onClick={onOpenNotifications}
          className="relative p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors"
          title="Notifications"
          aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} new` : ''}`}
        >
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500 ring-2 ring-bg animate-pulse" />}
        </button>
      </div>
    </header>
  );
};

export default Navbar;
