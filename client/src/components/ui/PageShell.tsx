import React from 'react';

interface PageShellProps {
  children: React.ReactNode;
  compact?: boolean;
}

/* Standard view shell: vertical fade-in, max width, consistent padding */
export const PageShell: React.FC<PageShellProps> = ({ children, compact = false }) => (
  <div className={compact ? 'page-shell-sm' : 'page-shell'}>{children}</div>
);

export default PageShell;
