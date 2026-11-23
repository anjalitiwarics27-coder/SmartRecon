import React from 'react';
import { Search, X } from 'lucide-react';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder?: string;
  shortcut?: string;
  compact?: boolean;
  iconOnly?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  className?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  onClear,
  placeholder = 'Search...',
  shortcut,
  compact = false,
  iconOnly = false,
  onFocus,
  onBlur,
  className,
}) => {
  const [isFocused, setIsFocused] = React.useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    onChange(v);
    if (!v && onClear) onClear();
  };

  if (iconOnly) {
    return (
      <button
        className="p-2.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors"
        title="Search"
        onClick={() => onFocus?.()}
      >
        <Search className="w-4 h-4" />
      </button>
    );
  }

  return (
    <div className={`relative w-full ${compact ? 'max-w-xs' : 'max-w-sm'} ${className || ''}`}>
      <Search className={`absolute left-3 top-1/2 -translate-y-1/2 ${isFocused ? 'text-indigo-400' : 'text-slate-400'} w-4 h-4`} />
      <input
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={handleChange}
        onFocus={() => { setIsFocused(true); onFocus?.(); }}
        onBlur={() => { setIsFocused(false); onBlur?.(); }}
        className={`w-full bg-[#161F33] border rounded-xl pr-16 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none transition-all ${
          isFocused ? 'border-indigo-500 ring-1 ring-indigo-500/30' : 'border-slate-800'
        }`}
      />
      {value && (
        <button
          onClick={() => { onChange(''); onClear?.(); }}
          className="absolute right-8 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
          title="Clear search"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      {!value && shortcut && (
        <kbd className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded border border-slate-700 font-mono">
          {shortcut}
        </kbd>
      )}
    </div>
  );
};

export default SearchInput;
