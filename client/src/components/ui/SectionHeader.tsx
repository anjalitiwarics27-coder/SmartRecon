import React from 'react';
import { LucideIcon, ArrowRight } from 'lucide-react';

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  action?: {
    label: string;
    onClick?: () => void;
    icon?: LucideIcon;
    tone?: 'primary' | 'secondary' | 'ghost';
    disabled?: boolean;
    href?: string;
  };
  actions?: React.ReactNode[];
  className?: string;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({ title, subtitle, action, actions, className }) => {
  const Action = action;
  return (
    <div className={`section-header ${className || ''}`}>
      <div>
        <h2 className="section-title">{title}</h2>
        {subtitle && <p className="section-subtitle">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-3">
        {actions?.map((node, i) => <div key={i}>{node}</div>)}
        {Action && (
          <button
            onClick={Action.onClick}
            disabled={Action.disabled}
            className="btn-primary disabled:opacity-50"
          >
            {Action.icon && <Action.icon className="w-4 h-4" />}
            <span>{Action.label}</span>
          </button>
        )}
      </div>
    </div>
  );
};
