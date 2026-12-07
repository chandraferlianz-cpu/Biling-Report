'use client';

import React from 'react';
import { formatRupiah } from '@/lib/api';

export interface TrendPoint {
  label: string;
  revenue: number;
  expense: number;
  profit: number;
}

export function TrendChart({ data }: { data: TrendPoint[] }) {
  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => [d.revenue, d.expense]),
  );

  return (
    <div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${Math.max(1, data.length)}, minmax(0, 1fr))`,
          gap: 12,
          alignItems: 'end',
          height: 210,
          paddingTop: 16,
          paddingBottom: 8,
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        {data.map((point) => {
          const revH = Math.max(4, Math.round((point.revenue / maxVal) * 168));
          const expH = Math.max(4, Math.round((point.expense / maxVal) * 168));
          return (
            <div
              key={point.label}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
                height: '100%',
                justifyContent: 'flex-end',
              }}
              title={`${point.label}\nPendapatan: ${formatRupiah(point.revenue)}\nPengeluaran: ${formatRupiah(point.expense)}\nLaba Bersih: ${formatRupiah(point.profit)}`}
            >
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 5, height: 172 }}>
                <div
                  style={{
                    width: 20,
                    height: revH,
                    borderRadius: '5px 5px 0 0',
                    background: 'var(--brand)',
                    transition: 'height 0.25s ease',
                  }}
                />
                <div
                  style={{
                    width: 20,
                    height: expH,
                    borderRadius: '5px 5px 0 0',
                    background: 'hsl(34, 82%, 58%)',
                    transition: 'height 0.25s ease',
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${Math.max(1, data.length)}, minmax(0, 1fr))`,
          gap: 12,
          marginTop: 8,
        }}
      >
        {data.map((point) => (
          <div key={point.label} style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
              {point.label}
            </div>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              {formatRupiah(point.revenue)}
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 18, marginTop: 14, fontSize: 12, color: 'var(--text-secondary)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: 'var(--brand)' }} />
          Pendapatan Masuk
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: 'hsl(34, 82%, 58%)' }} />
          Pengeluaran Operasional
        </span>
      </div>
    </div>
  );
}
