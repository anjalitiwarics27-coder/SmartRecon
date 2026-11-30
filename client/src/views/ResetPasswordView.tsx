import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';

interface ResetPasswordViewProps {
  token: string;
  onCancel: () => void;
}

export const ResetPasswordView: React.FC<ResetPasswordViewProps> = ({ token, onCancel }) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    if (newPassword.length < 8) return setError('Password must be at least 8 characters.');
    if (newPassword !== confirmPassword) return setError('Passwords do not match.');
    setLoading(true);
    try {
      const result = await api.resetPassword(token, newPassword);
      setMessage(result.message || 'Password updated successfully.');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setError(err.message || 'Could not reset password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#0B0F19] text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-[#111827] border border-slate-800 p-8 shadow-2xl">
        <div className="w-11 h-11 rounded-xl bg-indigo-600 flex items-center justify-center mb-5"><ShieldCheck className="w-6 h-6" /></div>
        <h1 className="text-2xl font-bold mb-2">Set a new password</h1>
        <p className="text-sm text-slate-400 mb-6">This reset link is single-use and expires after 30 minutes.</p>
        {!token ? <p className="text-sm text-red-300">This reset link is missing its token.</p> : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-300">{error}</div>}
            {message && <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-300">{message}</div>}
            <label className="block text-xs font-semibold text-slate-300">New password
              <div className="relative mt-1"><Lock className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" /><input type="password" required minLength={8} value={newPassword} onChange={e => setNewPassword(e.target.value)} className="w-full rounded-xl bg-[#161F33] border border-slate-800 pl-9 pr-3 py-2.5 text-xs" /></div>
            </label>
            <label className="block text-xs font-semibold text-slate-300">Confirm password
              <div className="relative mt-1"><Lock className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" /><input type="password" required minLength={8} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className="w-full rounded-xl bg-[#161F33] border border-slate-800 pl-9 pr-3 py-2.5 text-xs" /></div>
            </label>
            <button disabled={loading} className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-xs font-bold disabled:opacity-50">{loading ? 'Updating…' : 'Update password'}</button>
          </form>
        )}
        <button onClick={onCancel} className="mt-5 text-xs text-indigo-400 hover:underline">Return to sign in</button>
      </div>
    </main>
  );
};
