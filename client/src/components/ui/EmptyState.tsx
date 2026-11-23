import React from 'react';
import { LucideIcon, Sparkles } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void; icon?: LucideIcon };
  compact?: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon: Icon, title, description, action, compact }) => {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 px-8 py-14 text-center fade-in duration-300">
      <div className={`mx-auto flex w-16 h-16 items-center justify-center rounded-2xl bg-slate-800/80 ${compact ? 'mb-4' : 'mb-5'}`}>
        <Icon className="w-7 h-7 text-slate-500" />
      </div>
      <h3 className="text-lg font-bold text-white mt-2">{title}</h3>
      {description && <p className="text-xs text-slate-400 mt-1.5 max-w-sm mx-auto leading-relaxed">{description}</p>}
      {action && (
        <button
          onClick={action.onClick}
          className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md shadow-indigo-600/25 hover:from-indigo-500 hover:to-purple-500 active:scale-98 transition-all"
        >
          {action.icon && <action.icon className="w-4 h-4" />}
          {action.label}
        </button>
      )}
    </div>
  );
};
