import React from 'react';

export const StatSkeleton = () => <div className="skeleton-stat" />;

export const CardSkeleton = () => <div className="skeleton-card" />;

export const RowSkeleton = ({ cols = 8 }: { cols?: number }) => (
  <tr className="animate-pulse">
    {[...Array(cols)].map((_, i) => (
      <td key={i} className="py-4 px-4">
        <div className="h-3 w-full rounded bg-slate-800" />
      </td>
    ))}
  </tr>
);

export const LinesSkeleton = ({ lines = 4 }: { lines?: number }) => (
  <div className="space-y-3 animate-pulse">
    {[...Array(lines)].map((_, i) => (
      <div key={i} className="h-4 w-full rounded bg-slate-800" />
    ))}
  </div>
);
