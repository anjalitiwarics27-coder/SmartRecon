import React, { useState, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { Navbar } from './components/Navbar';
import { NotificationDrawer } from './components/NotificationDrawer';
import { ToastContainer, ToastMessage } from './components/Toast';
import { Modal } from './components/Modal';
import { GlobalSearch } from './components/GlobalSearch';
import { LandingPage } from './views/LandingPage';
import { AuthModal } from './views/AuthModal';
import { DashboardView } from './views/DashboardView';
import { UploadView } from './views/UploadView';
import { PurchaseOrdersView } from './views/PurchaseOrdersView';
import { ReconciliationView } from './views/ReconciliationView';
import { ReviewQueueView } from './views/ReviewQueueView';
import { InvoicesView } from './views/InvoicesView';
import { ReportsView } from './views/ReportsView';
import { ActivityLogView } from './views/ActivityLogView';
import { SettingsView } from './views/SettingsView';
import { HelpView } from './views/HelpView';
import { api } from './services/api';
import { User, NotificationItem, DashboardStats } from './types';
import confetti from 'canvas-confetti';

const KNOWN_VIEWS = new Set([
  'dashboard', 'upload', 'purchase-orders', 'reconciliation', 'review-queue',
  'invoices', 'reports', 'activity', 'settings', 'help', 'landing',
]);

export const App: React.FC = () => {
  const [currentView, setCurrentView] = useState<string>('landing');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [isNotifDrawerOpen, setIsNotifDrawerOpen] = useState(false);
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isSessionLoading, setIsSessionLoading] = useState(true);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [loadingStats, setLoadingStats] = useState(true);
  const [isReconciling, setIsReconciling] = useState(false);

  const addToast = (toast: Omit<ToastMessage, 'id'>) => {
    const id = Date.now().toString() + Math.random().toString(36).substring(2, 6);
    setToasts((prev) => [...prev, { ...toast, id }]);
  };
  const removeToast = (id: string) => setToasts((prev) => prev.filter((t) => t.id !== id));

  const refreshStats = async () => {
    try {
      const data = await api.getDashboardStats();
      setStats(data);
    } catch (err) {
      console.error('Stats error:', err);
    } finally {
      setLoadingStats(false);
    }
  };

  const refreshNotifications = async () => {
    try {
      const data = await api.getNotifications();
      setNotifications(data.notifications || []);
    } catch (err) {
      console.error('Notifications error:', err);
    }
  };

  useEffect(() => { refreshStats(); refreshNotifications(); }, []);

  // Refresh data after a session is established (auth-enforced routes)
  useEffect(() => {
    if (user) {
      refreshStats();
      refreshNotifications();
    }
  }, [user]);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      const token = localStorage.getItem('smart_recon_token');
      if (!token) {
        setCurrentView('landing');
        setIsSessionLoading(false);
        return;
      }
      try {
        const session = await api.getMe();
        if (active) setUser(session.user);
      } catch {
        localStorage.removeItem('smart_recon_token');
        if (active) setCurrentView('landing');
      } finally {
        if (active) setIsSessionLoading(false);
      }
    };
    void restoreSession();
    return () => { active = false; };
  }, []);

  // Redirect unknown views to a safe destination
  useEffect(() => {
    if (!KNOWN_VIEWS.has(currentView)) setCurrentView('dashboard');
  }, [currentView]);

  // Keyboard shortcuts & global search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isMod = e.ctrlKey || e.metaKey;
      const tag = (document.activeElement as HTMLElement | null)?.tagName?.toLowerCase();
      if (isMod && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setIsGlobalSearchOpen((v) => !v);
        return;
      }
      if (isMod && e.key === 'r' && currentView === 'reconciliation') {
        e.preventDefault();
        handleBatchReconcile();
        return;
      }
      if (!isMod && !tag) {
        const map: Record<string, string> = { u: 'upload', i: 'invoices', p: 'purchase-orders', a: 'activity', s: 'settings', w: 'reports' };
        const target = map[e.key.toLowerCase()];
        if (target) { e.preventDefault(); setCurrentView(target); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentView]);

  const handleSwitchRole = (newRole: 'Admin' | 'Finance Reviewer' | 'Auditor') => {
    const roleData: Record<string, { name: string; email: string }> = {
      Admin: { name: 'Swapnil', email: 'admin@smartrecon.io' },
      'Finance Reviewer': { name: 'Sujal Keshri', email: 'reviewer@smartrecon.io' },
      Auditor: { name: 'Arjun', email: 'auditor@smartrecon.io' },
    };
    const target = roleData[newRole];
    setUser({ id: `user-${newRole.toLowerCase()}`, name: target.name, email: target.email, role: newRole, organization: 'Volt Enterprise Finance' });
    addToast({ type: 'info', title: 'Active Role Switched', message: `Now operating with ${newRole} privileges as ${target.name}.` });
  };

  const handleBatchReconcile = async () => {
    setIsReconciling(true);
    try {
      const res = await api.runAllReconciliations();
      confetti({ particleCount: 75, spread: 60, origin: { y: 0.6 } });
      addToast({ type: 'success', title: 'Batch Reconciliation Completed', message: res.message || 'All invoices re-evaluated against purchase orders.' });
      refreshStats(); refreshNotifications();
    } catch (err: any) {
      addToast({ type: 'error', title: 'Batch Reconciliation Failed', message: err.message });
    } finally { setIsReconciling(false); }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await api.markNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      addToast({ type: 'info', title: 'Notifications Cleared', message: 'All alerts marked as read.' });
    } catch {}
  };

  const handleLogout = () => {
    localStorage.removeItem('smart_recon_token');
    setUser(null);
    setCurrentView('landing');
    addToast({ type: 'info', title: 'Signed Out', message: 'You have exited the platform console.' });
  };

  const handleNavigate = (view: string) => setCurrentView(view);

  if (isSessionLoading) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center text-slate-300 fade-in">
        <div className="flex items-center gap-3">
          <div className="w-3.5 h-3.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '0s' }} />
          <div className="w-3.5 h-3.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '0.15s' }} />
          <div className="w-3.5 h-3.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '0.3s' }} />
          <p className="text-sm font-medium">Restoring your session...</p>
        </div>
      </div>
    );
  }

  // Public landing page
  if (currentView === 'landing') {
    return (
      <>
        <LandingPage
          onOpenSignIn={() => { setAuthMode('signin'); setIsAuthOpen(true); }}
          onOpenRegister={() => { setAuthMode('register'); setIsAuthOpen(true); }}
          onEnterApp={() => setCurrentView('dashboard')}
          onShowLegal={(type) => setLegalModal(type)}
        />
        <AuthModal
          isOpen={isAuthOpen}
          initialMode={authMode}
          onClose={() => setIsAuthOpen(false)}
          onAuthSuccess={(u, token) => { setUser(u); localStorage.setItem('smart_recon_token', token); setCurrentView('dashboard'); }}
          onAddToast={addToast}
        />
        <ToastContainer toasts={toasts} onDismiss={removeToast} />
        {legalModal && (
          <Modal isOpen={!!legalModal} onClose={() => setLegalModal(null)} title={legalModal === 'terms' ? 'Terms of Service' : 'Privacy Policy'} size="lg">
            <div className="space-y-4 text-xs text-slate-300 leading-relaxed max-h-[60vh] overflow-y-auto space-y-3">
              <h4 className="font-bold text-white text-sm">Smart Recon Enterprise Governance & Compliance</h4>
              <p>Smart Recon is an automated invoice reconciliation and accounts payable financial operations platform. This system implements automated 3-way matching algorithms to ensure vendor invoices accurately conform to contracted purchase orders.</p>
              <h5 className="font-bold text-white mt-2">1. Algorithmic Data Validation</h5>
              <p>Text-based PDF parsing is executed locally by the application server. Scanned documents and image OCR are not supported. The system evaluates tolerance rules, date bounds, and math consistency to protect corporate spend.</p>
              <h5 className="font-bold text-white mt-2">2. Traceable Decision Audit Trail</h5>
              <p>Every manual override, variance approval, or document rejection requires authenticated reviewer sign-off and is immutably logged for financial and compliance auditability.</p>
            </div>
          </Modal>
        )}
      </>
    );
  }

  // Authenticated console
  return (
    <div className="min-h-screen bg-bg flex">
      <Sidebar
        currentView={currentView}
        onNavigate={(v) => setCurrentView(v)}
        pendingReviewsCount={stats?.kpi.pendingReviews.count || 0}
        user={user}
        onLogout={handleLogout}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        onViewLanding={() => setCurrentView('landing')}
      />

      <div className={`flex-1 flex flex-col transition-all duration-300 ${sidebarCollapsed ? 'pl-20' : 'pl-64'}`}>
        <Navbar
          user={user}
          onSwitchRole={handleSwitchRole}
          onNavigate={(v) => setCurrentView(v)}
          notifications={notifications}
          onOpenNotifications={() => setIsNotifDrawerOpen(true)}
          onBatchReconcile={handleBatchReconcile}
          onOpenGlobalSearch={() => setIsGlobalSearchOpen(true)}
          isReconciling={isReconciling}
          collapsed={sidebarCollapsed}
        />

        <main className="flex-1 pt-20 pb-12 fade-in duration-300">
          <div key={currentView} className="h-full animate-fade-in">
            {currentView === 'dashboard' && <DashboardView stats={stats} loading={loadingStats} onRefresh={refreshStats} onNavigate={handleNavigate} onBatchReconcile={handleBatchReconcile} isReconciling={isReconciling} />}
            {currentView === 'upload' && <UploadView onAddToast={addToast} onNavigate={handleNavigate} onRefreshData={() => { refreshStats(); refreshNotifications(); }} />}
            {currentView === 'purchase-orders' && <PurchaseOrdersView onAddToast={addToast} onNavigate={handleNavigate} />}
            {currentView === 'reconciliation' && <ReconciliationView onAddToast={addToast} onNavigate={handleNavigate} isReconciling={isReconciling} onBatchReconcile={handleBatchReconcile} />}
            {currentView === 'review-queue' && <ReviewQueueView onAddToast={addToast} onRefreshData={() => { refreshStats(); refreshNotifications(); }} user={user} />}
            {currentView === 'invoices' && <InvoicesView onAddToast={addToast} onNavigate={handleNavigate} />}
            {currentView === 'reports' && <ReportsView onAddToast={addToast} />}
            {currentView === 'activity' && <ActivityLogView onAddToast={addToast} />}
            {currentView === 'settings' && <SettingsView user={user} onAddToast={addToast} />}
            {currentView === 'help' && <HelpView onAddToast={addToast} />}
          </div>
        </main>
      </div>

      <NotificationDrawer
        isOpen={isNotifDrawerOpen}
        onClose={() => setIsNotifDrawerOpen(false)}
        notifications={notifications}
        onMarkAllRead={handleMarkAllNotificationsRead}
        onNavigate={handleNavigate}
      />

      <AuthModal
        isOpen={isAuthOpen}
        initialMode={authMode}
        onClose={() => setIsAuthOpen(false)}
        onAuthSuccess={(u, token) => { setUser(u); localStorage.setItem('smart_recon_token', token); }}
        onAddToast={addToast}
      />

      <GlobalSearch isOpen={isGlobalSearchOpen} onClose={() => setIsGlobalSearchOpen(false)} onNavigate={(v) => { setCurrentView(v); setIsGlobalSearchOpen(false); }} />

      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </div>
  );
};
