import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  maxWidth,
  size = 'md',
}) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      if (isOpen) {
        // Native <dialog>.showModal() throws InvalidStateError if already open.
        // Don't render `open` attribute; drive it purely via showModal()/close().
        if (!el.open) el.showModal();
        document.body.style.overflow = 'hidden';
      } else {
        if (el.open) el.close();
        document.body.style.overflow = '';
      }
    } catch {
      /* ignore dialog state races */
    }
  }, [isOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const widths: Record<NonNullable<ModalProps['size']>, string> = {
    sm: 'sm:max-w-md',
    md: 'sm:max-w-2xl',
    lg: 'sm:max-w-3xl',
    xl: 'sm:max-w-5xl',
  };
  const width = maxWidth || widths[size];

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={`rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl p-0 ${width} max-h-[88vh] backdrop-blur-sm fade-in`}
      onClick={(e) => {
        if ((e.target as HTMLElement) === e.currentTarget) onClose();
      }}
    >
      {isOpen && (
        <div className="animate-fade-in">
          <header className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/40">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-purple-500 flex items-center justify-center shadow-lg shadow-indigo-500/20 shrink-0">
                <svg className="w-4 h-4 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <line x1="3" y1="9" x2="21" y2="9" />
                </svg>
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-white tracking-tight truncate">{title}</h3>
                {subtitle && <p className="text-xs text-slate-400 mt-0.5 truncate">{subtitle}</p>}
              </div>
            </div>
            <button onClick={onClose} className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors shrink-0" aria-label="Close">
              <X className="w-5 h-5" />
            </button>
          </header>

          <div className="max-h-[60vh] overflow-y-auto">
            <div className="p-6 sm:p-7">{children}</div>
          </div>
        </div>
      )}
    </dialog>
  );
};

export default Modal;
