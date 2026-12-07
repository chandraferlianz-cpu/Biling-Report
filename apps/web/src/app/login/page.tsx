'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Wifi, Lock, Mail } from 'lucide-react';
import { apiFetch, AuthUser, setAuthSession } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('owner@nusantarafiber.id');
  const [password, setPassword] = useState('admin123');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ email, password }),
      });
      setAuthSession(res.token, res.user);
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-screen">
      <div className="auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 22 }}>
          <div className="brand-mark" style={{ width: 42, height: 42 }}>
            <Wifi size={22} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em' }}>
              Biling-Report
            </h1>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Sistem Billing ISP, Laporan & MikroTik RouterOS v7
            </p>
          </div>
        </div>

        {error && <div className="alert alert-danger">{error}</div>}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label htmlFor="login-email">Email Staf</label>
            <div style={{ position: 'relative' }}>
              <Mail
                size={15}
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
              />
              <input
                id="login-email"
                type="email"
                className="input"
                style={{ width: '100%', paddingLeft: 34 }}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="login-password">Password</label>
            <div style={{ position: 'relative' }}>
              <Lock
                size={15}
                style={{
                  position: 'absolute',
                  left: 11,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
              />
              <input
                id="login-password"
                type="password"
                className="input"
                style={{ width: '100%', paddingLeft: 34 }}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%', height: 40, marginTop: 4 }}
            disabled={loading}
            id="btn-login-submit"
          >
            {loading ? 'Memeriksa kredensial...' : 'Masuk ke Panel Billing'}
          </button>
        </form>

        <div
          style={{
            marginTop: 20,
            padding: 12,
            borderRadius: 10,
            background: 'var(--bg-subtle)',
            fontSize: 12,
            color: 'var(--text-secondary)',
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Akun Demo Siap Pakai:</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setEmail('owner@nusantarafiber.id');
                setPassword('admin123');
              }}
            >
              Isi Akun Owner
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setEmail('kasir@nusantarafiber.id');
                setPassword('kasir123');
              }}
            >
              Isi Akun Kasir
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
