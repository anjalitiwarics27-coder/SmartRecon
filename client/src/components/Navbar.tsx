import React from 'react';
import {
  Search, Bell, GitCompare, Command, Plus, ShieldCheck,
} from 'lucide-react';
import { User, NotificationItem } from '../types';

interface NavbarProps {
  user: User | null;
  onNavigate: (view: string) => void;
  notifications: NotificationItem[];
  onOpenNotifications: () => void;
  onBatchReconcile: () => void;
  onOpenGlobalSearch: () => void;
  isReconciling: boolean;
  collapsed: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  user, onNavigate, notifications, onOpenNotifications, onBatchReconcile,
  onOpenGlobalSearch, isReconciling, collapsed,
}) => {
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const canOperate = user?.role === 'Admin' || user?.role === 'Finance Reviewer';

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

        {canOperate && <button
          onClick={() => onNavigate('upload')}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md shadow-indigo-600/25 hover:from-indigo-500 hover:to-purple-500 active:scale-98 transition-all"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Upload Invoice</span>
        </button>}
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Quick Batch Reconcile */}
        {canOperate && <button
          onClick={onBatchReconcile}
          disabled={isReconciling}
          className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-500/10 text-indigo-400 border border-indigo-500/30 hover:bg-indigo-500/20 active:scale-98 transition-all disabled:opacity-50"
          title="Run Auto-Reconcile (Cmd/Ctrl+R on reconciliation view)"
        >
          <GitCompare className={`w-3.5 h-3.5 ${isReconciling ? 'animate-spin' : ''}`} />
          {isReconciling ? 'Running Matching...' : 'Run Auto-Reconcile'}
        </button>}

        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 border border-slate-800 text-slate-300" title="Authenticated role">
          <ShieldCheck className="w-3.5 h-3.5 text-indigo-400" />
          <span className="hidden md:inline text-slate-400">Role:</span>
          <span className="font-semibold text-white">{user?.role || 'Reviewer'}</span>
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
