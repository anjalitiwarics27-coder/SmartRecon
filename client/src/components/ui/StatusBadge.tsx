import React from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Clock,
  PlayCircle,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  XCircle,
  FileWarning,
  History,
  ArrowUpRight,
  ArrowDownLeft,
} from 'lucide-react';

export type StatusTone =
  | 'matched' | 'partial' | 'mismatch' | 'review' | 'corrupt'
  | 'info' | 'warning' | 'danger' | 'success' | 'idle';

const ICONS: Record<StatusTone, React.FC<{ className?: string }>> = {
  matched: CheckCircle2,
  partial: AlertTriangle,
  mismatch: AlertCircle,
  review: Clock,
  corrupt: FileWarning,
  info: PlayCircle,
  warning: AlertTriangle,
  danger: XCircle,
  success: CheckCircle2,
  idle: ShieldCheck,
};

export const toneFor = (value?: string, fallback: StatusTone = 'idle'): StatusTone => {
  const v = (value || '').toUpperCase();
  if (['MATCHED', 'CLEARED', 'APPROVED', 'APPROVE', 'CLEAR'].includes(v)) return 'matched';
  if (['PARTIAL_MATCH', 'PARTIAL', 'TOLERATED'].includes(v)) return 'partial';
  if (['REVIEW_REQUIRED', 'REVIEW', 'PENDING', 'UPLOADED', 'PROCESSING'].includes(v)) return 'review';
  if (['MISMATCH', 'DIFF'].includes(v)) return 'mismatch';
  if (['CORRUPT'].includes(v)) return 'corrupt';
  if (['RETURNED', 'RE_RUN', 'RETRY'].includes(v)) return 'warning';
  if (['REJECTED', 'REJECT', 'FAILED', 'INVALID'].includes(v)) return 'danger';
  if (['INFO'].includes(v)) return 'info';
  return fallback;
};

interface StatusBadgeProps {
  status?: string;
  tone?: StatusTone;
  icon?: boolean;
  children?: React.ReactNode;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, tone, icon = false, children, className }) => {
  const t = tone ?? toneFor(status);
  const Icon = ICONS[t];
  return (
    <span className={`badge badge--${t} ${className || ''}`}>
      {icon && <Icon className="w-3 h-3" />}
      {children ?? (status ? status.replace(/_/g, ' ') : '')}
    </span>
  );
};

/* Directional variance chip (smaller, inline) */
export const VarianceChip: React.FC<{ amount: number; threshold?: number }> = ({ amount, threshold = 0 }) => {
  const negative = amount < 0;
  const show = Math.abs(amount) >= threshold;
  const tone: StatusTone = negative && show ? 'danger' : show ? 'warning' : 'matched';
  const Icon = negative ? ArrowDownLeft : ArrowUpRight;
  return (
    <span className={`badge ${tone === 'matched' ? '' : `badge--${tone}`} text-[10px] px-2 py-0.5`}>
      <Icon className="w-2.5 h-2.5" />
      ${Math.abs(amount).toLocaleString('en-US', { maximumFractionDigits: 2 })}
    </span>
  );
};

export default StatusBadge;
