'use client';

import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  itemLabel?: string;
}

export function Pagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel = 'data',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(totalItems, safePage * pageSize);

  const pageNumbers: Array<number | '...'> = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pageNumbers.push(i);
  } else {
    pageNumbers.push(1);
    if (safePage > 3) pageNumbers.push('...');
    const from = Math.max(2, safePage - 1);
    const to = Math.min(totalPages - 1, safePage + 1);
    for (let i = from; i <= to; i++) pageNumbers.push(i);
    if (safePage < totalPages - 2) pageNumbers.push('...');
    pageNumbers.push(totalPages);
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        flexWrap: 'wrap',
        padding: '12px 16px',
        borderTop: '1px solid var(--border-subtle)',
        background: 'hsl(210, 22%, 98.5%)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, color: 'var(--text-secondary)' }}>
        <span>
          Menampilkan <strong className="mono">{startIndex}–{endIndex}</strong> dari{' '}
          <strong className="mono">{totalItems}</strong> {itemLabel}
        </span>
        {onPageSizeChange && (
          <select
            className="select"
            style={{ height: 30, fontSize: 12, padding: '0 8px' }}
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
              onPageChange(1);
            }}
            aria-label="Jumlah data per halaman"
          >
            <option value={20}>20 / halaman</option>
            <option value={50}>50 / halaman</option>
            <option value={100}>100 / halaman</option>
          </select>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={safePage <= 1}
          onClick={() => onPageChange(1)}
          title="Halaman pertama"
          style={{ padding: '0 7px' }}
        >
          <ChevronsLeft size={14} />
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
        >
          <ChevronLeft size={14} />
          Prev
        </button>

        {pageNumbers.map((p, idx) =>
          p === '...' ? (
            <span
              key={`dots-${idx}`}
              style={{ padding: '0 6px', fontSize: 12, color: 'var(--text-muted)' }}
            >
              ...
            </span>
          ) : (
            <button
              key={p}
              type="button"
              className={`btn btn-sm ${p === safePage ? 'btn-primary' : 'btn-secondary'}`}
              style={{ minWidth: 30, padding: '0 8px' }}
              onClick={() => onPageChange(p)}
            >
              {p}
            </button>
          ),
        )}

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
        >
          Next
          <ChevronRight size={14} />
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(totalPages)}
          title="Halaman terakhir"
          style={{ padding: '0 7px' }}
        >
          <ChevronsRight size={14} />
        </button>
      </div>
    </div>
  );
}
