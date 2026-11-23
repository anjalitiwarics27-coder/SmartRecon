import React from 'react';
import { CheckCircle2, AlertTriangle, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'warning' | 'error' | 'info';
  title: string;
  message?: string;
}

const THEME: Record<ToastMessage['type'], { ring: string; icon: React.ReactNode }> = {
  success: { ring: 'ring-emerald-500/30 bg-emerald-950/90', icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" /> },
  error: { ring: 'ring-red-500/30 bg-red-950/90', icon: <AlertCircle className="w-4 h-4 text-red-400" /> },
  warning: { ring: 'ring-amber-500/30 bg-amber-950/90', icon: <AlertTriangle className="w-4 h-4 text-amber-400" /> },
  info: { ring: 'ring-indigo-500/30 bg-indigo-950/90', icon: <Info className="w-4 h-4 text-indigo-400" /> },
};

interface ToastProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastProps> = ({ toasts, onDismiss }) => {
  return (
    <div className="fixed bottom-5 right-5 z-60 flex flex-col gap-2 max-w-sm pointer-events-none" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
};

const ToastItem: React.FC<{ toast: ToastMessage; onDismiss: (id: string) => void }> = ({ toast, onDismiss }) => {
  const theme = THEME[toast.type];

  return (
    <div
      className={`pointer-events-auto px-4 py-3.5 rounded-xl border shadow-2xl flex items-start gap-3 backdrop-blur-xl animate-in slide-in-from-bottom-2 fade-in ${theme.ring}`}
    >
      <div className="mt-0.5 shrink-0">{theme.icon}</div>
      <div className="flex-1 min-w-0">
        <h4 className="text-xs font-bold text-white">{toast.title}</h4>
        {toast.message && <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">{toast.message}</p>}
      </div>
      <button
        onClick={() => onDismiss(toast.id)}
        className="shrink-0 p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors"
        title="Dismiss"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export default ToastContainer;
