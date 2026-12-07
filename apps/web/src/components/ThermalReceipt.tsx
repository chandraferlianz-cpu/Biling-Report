'use client';

import React from 'react';
import { Printer } from 'lucide-react';
import { formatDateTime, formatRupiah, METHOD_LABELS } from '@/lib/api';

export interface ReceiptData {
  isp: { name: string; phone: string; address: string };
  paymentNo: string;
  invoiceNo: string;
  customerName: string;
  customerCode: string;
  packageName: string;
  periodLabel: string;
  method: string;
  cashierName?: string;
  amount: number;
  paidAt: string;
  unisolated?: boolean;
}

export function ThermalReceipt({ data }: { data: ReceiptData }) {
  return (
    <div>
      <div className="thermal-receipt">
        <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 14 }}>
          {data.isp.name}
        </div>
        <div style={{ textAlign: 'center', fontSize: 11, color: '#475569' }}>
          {data.isp.address}
          <br />
          WA/Telp: {data.isp.phone}
        </div>
        <div className="thermal-divider" />
        <div style={{ textAlign: 'center', fontWeight: 700 }}>BUKTI PEMBAYARAN LUNAS</div>
        <div className="thermal-divider" />

        <div className="thermal-row">
          <span>No. Bayar</span>
          <span>{data.paymentNo}</span>
        </div>
        <div className="thermal-row">
          <span>Invoice</span>
          <span>{data.invoiceNo}</span>
        </div>
        <div className="thermal-row">
          <span>Tanggal</span>
          <span>{formatDateTime(data.paidAt)}</span>
        </div>
        <div className="thermal-row">
          <span>Pelanggan</span>
          <span>{data.customerName}</span>
        </div>
        <div className="thermal-row">
          <span>ID Pelanggan</span>
          <span>{data.customerCode}</span>
        </div>
        <div className="thermal-row">
          <span>Paket</span>
          <span>{data.packageName}</span>
        </div>
        <div className="thermal-row">
          <span>Periode</span>
          <span>{data.periodLabel}</span>
        </div>
        <div className="thermal-row">
          <span>Metode</span>
          <span>{METHOD_LABELS[data.method] || data.method}</span>
        </div>
        {data.cashierName && (
          <div className="thermal-row">
            <span>Kasir</span>
            <span>{data.cashierName}</span>
          </div>
        )}

        <div className="thermal-divider" />
        <div className="thermal-row" style={{ fontWeight: 700, fontSize: 13 }}>
          <span>TOTAL BAYAR</span>
          <span>{formatRupiah(data.amount)}</span>
        </div>
        <div className="thermal-divider" />

        <div style={{ textAlign: 'center', fontSize: 11 }}>
          {data.unisolated ? 'Layanan otomatis aktif kembali (Unisolir OK).' : 'Status Layanan: AKTIF'}
          <br />
          Terima kasih atas pembayaran Anda.
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => window.print()}
          id="btn-print-receipt"
        >
          <Printer size={15} />
          Cetak Struk Thermal (58mm / 80mm)
        </button>
      </div>
    </div>
  );
}
