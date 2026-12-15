'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api';

type BandwidthRange = 'live' | '1h' | '6h' | '24h' | '7d';

interface RouterInterface {
  id: string;
  name: string;
  type: string;
  running: boolean;
  disabled: boolean;
  comment?: string;
}

interface RouterInterfacesGroup {
  routerId: string;
  routerName: string;
  areaPop: string;
  reachable: boolean;
  error?: string;
  interfaces: RouterInterface[];
}

interface BandwidthTarget {
  routerId: string;
  routerName: string;
  areaPop: string;
  interfaceName: string;
  interfaceComment?: string;
  autoDetected: boolean;
}

interface BandwidthPoint {
  timestamp: string;
  label: string;
  rxMbps: number;
  txMbps: number;
  totalMbps: number;
}

interface BandwidthTrendResponse {
  target: BandwidthTarget | null;
  range: BandwidthRange;
  live: {
    rxBps: number;
    txBps: number;
    totalBps: number;
    rxMbps: number;
    txMbps: number;
    totalMbps: number;
    sampledAt: string;
  } | null;
  summary: {
    avgRxMbps: number;
    avgTxMbps: number;
    avgTotalMbps: number;
    peakRxMbps: number;
    peakTxMbps: number;
    peakTotalMbps: number;
    sampleCount: number;
  };
  points: BandwidthPoint[];
  error?: string;
}

const STORAGE_KEY = 'biling_report_bw_target_v1';

const RANGE_OPTIONS: Array<{ value: BandwidthRange; label: string }> = [
  { value: 'live', label: 'Live' },
  { value: '1h', label: '1 Jam' },
  { value: '6h', label: '6 Jam' },
  { value: '24h', label: '24 Jam' },
  { value: '7d', label: '7 Hari' },
];

const COLOR_TOTAL = '#1d74d8';
const COLOR_RX = '#56b4f9';
const COLOR_TX = '#f97316';

function formatRateMbps(mbps: number): string {
  if (!Number.isFinite(mbps) || mbps <= 0) return '0 Mbps';
  if (mbps < 1) {
    return `${Math.round(mbps * 1000)} Kbps`;
  }
  if (mbps >= 1000) {
    return `${(mbps / 1000).toFixed(2)} Gbps`;
  }
  return `${mbps.toFixed(mbps >= 100 ? 1 : 2)} Mbps`;
}

function niceAxisMax(rawMax: number): number {
  if (rawMax <= 0) return 10;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const normalized = rawMax / magnitude;
  let step = 1;
  if (normalized <= 1.2) step = 1.2;
  else if (normalized <= 1.5) step = 1.5;
  else if (normalized <= 2) step = 2;
  else if (normalized <= 2.5) step = 2.5;
  else if (normalized <= 3) step = 3;
  else if (normalized <= 4) step = 4;
  else if (normalized <= 5) step = 5;
  else if (normalized <= 6) step = 6;
  else if (normalized <= 8) step = 8;
  else step = 10;
  return step * magnitude;
}

export function BandwidthTrendCard() {
  const [groups, setGroups] = useState<RouterInterfacesGroup[]>([]);
  const [selectedRouterId, setSelectedRouterId] = useState<string>('');
  const [selectedInterface, setSelectedInterface] = useState<string>('');
  const [range, setRange] = useState<BandwidthRange>('live');
  const [trend, setTrend] = useState<BandwidthTrendResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [error, setError] = useState('');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Muat daftar interface dari semua router MikroTik aktif + cek pilihan tersimpan
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{
          groups: RouterInterfacesGroup[];
          defaultTarget: BandwidthTarget | null;
        }>('/routers/bandwidth-interfaces');
        if (!active) return;
        setGroups(res.groups);

        let saved: { routerId?: string; interfaceName?: string } | null = null;
        try {
          const raw = window.localStorage.getItem(STORAGE_KEY);
          if (raw) saved = JSON.parse(raw);
        } catch {
          saved = null;
        }

        const savedExists =
          saved?.routerId &&
          saved?.interfaceName &&
          res.groups.some(
            (g) =>
              g.routerId === saved!.routerId &&
              g.interfaces.some((i) => i.name === saved!.interfaceName),
          );

        if (savedExists && saved?.routerId && saved?.interfaceName) {
          setSelectedRouterId(saved.routerId);
          setSelectedInterface(saved.interfaceName);
        } else if (res.defaultTarget) {
          setSelectedRouterId(res.defaultTarget.routerId);
          setSelectedInterface(res.defaultTarget.interfaceName);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Gagal memuat daftar interface MikroTik');
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const fetchTrend = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const qs = new URLSearchParams();
        qs.set('range', range);
        if (selectedRouterId && selectedInterface) {
          qs.set('routerId', selectedRouterId);
          qs.set('interfaceName', selectedInterface);
        }
        const res = await apiFetch<BandwidthTrendResponse>(`/routers/bandwidth-trend?${qs.toString()}`);
        setTrend(res);
        setError(res.error || '');
        if (!selectedRouterId && res.target) {
          setSelectedRouterId(res.target.routerId);
          setSelectedInterface(res.target.interfaceName);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal memuat tren bandwidth');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [range, selectedRouterId, selectedInterface],
  );

  useEffect(() => {
    fetchTrend(false);
  }, [fetchTrend]);

  // Polling live otomatis: tiap 5 detik di mode Live, tiap 30 detik di rentang lebih panjang
  useEffect(() => {
    if (!autoRefresh) return;
    const intervalMs = range === 'live' ? 5000 : 30000;
    const timer = setInterval(() => {
      void fetchTrend(true);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [autoRefresh, range, fetchTrend]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.routerId === selectedRouterId) || groups[0] || null,
    [groups, selectedRouterId],
  );

  function handleSelectRouter(nextRouterId: string) {
    setSelectedRouterId(nextRouterId);
    const nextGroup = groups.find((g) => g.routerId === nextRouterId);
    const firstIface = nextGroup?.interfaces[0]?.name || '';
    setSelectedInterface(firstIface);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ routerId: nextRouterId, interfaceName: firstIface }),
      );
    } catch {
      // ignore storage quota errors
    }
  }

  function handleSelectInterface(nextIface: string) {
    setSelectedInterface(nextIface);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ routerId: selectedRouterId, interfaceName: nextIface }),
      );
    } catch {
      // ignore
    }
  }

  // Persiapan titik grafik SVG (minimal 2 titik untuk garis mulus)
  const points = useMemo<BandwidthPoint[]>(() => {
    const raw = trend?.points ?? [];
    if (raw.length === 1) {
      return [raw[0], { ...raw[0] }];
    }
    if (raw.length === 0 && trend?.live) {
      const p: BandwidthPoint = {
        timestamp: trend.live.sampledAt,
        label: new Date(trend.live.sampledAt).toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        rxMbps: trend.live.rxMbps,
        txMbps: trend.live.txMbps,
        totalMbps: trend.live.totalMbps,
      };
      return [p, p];
    }
    return raw;
  }, [trend]);

  const chart = useMemo(() => {
    const width = 920;
    const height = 250;
    const padLeft = 58;
    const padRight = 18;
    const padTop = 18;
    const padBottom = 30;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const rawMax = Math.max(
      0.5,
      ...points.flatMap((p) => [p.totalMbps, p.rxMbps, p.txMbps]),
    );
    const yMax = niceAxisMax(rawMax * 1.12);

    const xAt = (i: number) =>
      points.length <= 1 ? padLeft : padLeft + (i / (points.length - 1)) * plotW;
    const yAt = (val: number) => padTop + plotH - (Math.min(val, yMax) / yMax) * plotH;

    const totalPath = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.totalMbps).toFixed(1)}`).join(' ');
    const rxPath = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.rxMbps).toFixed(1)}`).join(' ');
    const txPath = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.txMbps).toFixed(1)}`).join(' ');

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      val: yMax * ratio,
      y: yAt(yMax * ratio),
    }));

    const xLabelCount = Math.min(6, Math.max(2, points.length));
    const xTicks: Array<{ idx: number; x: number; label: string }> = [];
    if (points.length > 0) {
      for (let t = 0; t < xLabelCount; t++) {
        const idx = Math.round((t / (xLabelCount - 1)) * (points.length - 1));
        if (!xTicks.some((k) => k.idx === idx)) {
          xTicks.push({ idx, x: xAt(idx), label: points[idx].label });
        }
      }
    }

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      yMax,
      xAt,
      yAt,
      totalPath,
      rxPath,
      txPath,
      yTicks,
      xTicks,
    };
  }, [points]);

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!svgRef.current || points.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * chart.width;
    const ratio = (relX - chart.padLeft) / chart.plotW;
    const clamped = Math.max(0, Math.min(1, ratio));
    const idx = Math.round(clamped * (points.length - 1));
    setHoverIdx(idx);
  }

  const hoveredPoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const activeInterfaceTitle = trend?.target?.interfaceName || selectedInterface || 'VLAN 501 Metro';

  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <div
        className="card-header"
        style={{ flexWrap: 'wrap', gap: 12, alignItems: 'center' }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Activity size={17} color={COLOR_TOTAL} />
            <h2 className="card-title">
              Tren Load Bandwidth — {activeInterfaceTitle}
            </h2>
            <span
              className="badge badge-success"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: '#16a34a',
                  display: 'inline-block',
                }}
              />
              {autoRefresh ? (range === 'live' ? 'LIVE 5 dtk' : 'Auto 30 dtk') : 'Jeda'}
            </span>
          </div>
          <p className="card-desc">
            {trend?.target
              ? `Monitoring trafik Data Sharing secara real-time di ${trend.target.routerName} (${trend.target.areaPop})`
              : 'Monitoring grafik load bandwidth Data Sharing (Total, Download RX, Upload TX) dari MikroTik'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {groups.length > 0 && (
            <>
              <select
                className="select"
                style={{ width: 'auto', minWidth: 165, padding: '6px 10px', fontSize: 12.5 }}
                value={selectedRouterId}
                onChange={(e) => handleSelectRouter(e.target.value)}
                title="Pilih Router MikroTik"
              >
                {groups.map((g) => (
                  <option key={g.routerId} value={g.routerId}>
                    {g.routerName}
                  </option>
                ))}
              </select>

              <select
                className="select mono"
                style={{ width: 'auto', minWidth: 180, padding: '6px 10px', fontSize: 12.5 }}
                value={selectedInterface}
                onChange={(e) => handleSelectInterface(e.target.value)}
                title="Pilih Interface / VLAN"
              >
                {(activeGroup?.interfaces ?? []).map((iface) => (
                  <option key={iface.id || iface.name} value={iface.name}>
                    {iface.name}
                    {iface.comment ? ` — ${iface.comment}` : ''}
                    {!iface.running ? ' (down)' : ''}
                  </option>
                ))}
              </select>
            </>
          )}

          <div
            style={{
              display: 'inline-flex',
              border: '1px solid var(--border-subtle)',
              borderRadius: 8,
              overflow: 'hidden',
              background: 'var(--bg-canvas)',
            }}
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setRange(opt.value)}
                  style={{
                    border: 'none',
                    padding: '6px 10px',
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer',
                    background: active ? COLOR_TOTAL : 'transparent',
                    color: active ? '#fff' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setAutoRefresh((v) => !v)}
            title="Aktifkan / jeda pembaruan otomatis"
          >
            {autoRefresh ? 'Jeda' : 'Lanjut'}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => fetchTrend(false)}
            disabled={refreshing}
            title="Tarik sampel trafik sekarang"
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="card-body">
        {error && (
          <div className="alert alert-warning" style={{ marginBottom: 14, fontSize: 12.5 }}>
            {error}
          </div>
        )}

        {/* Ringkasan Live & Peak */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: 10,
            marginBottom: 16,
          }}
        >
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-canvas)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', background: COLOR_TOTAL }} />
              Total Load (RX + TX)
            </div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: COLOR_TOTAL, marginTop: 3 }}>
              {formatRateMbps(trend?.live?.totalMbps ?? trend?.summary.avgTotalMbps ?? 0)}
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Peak {formatRateMbps(trend?.summary.peakTotalMbps ?? 0)}
            </div>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-canvas)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', background: COLOR_RX }} />
              Download (RX)
            </div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: '#0284c7', marginTop: 3 }}>
              {formatRateMbps(trend?.live?.rxMbps ?? trend?.summary.avgRxMbps ?? 0)}
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Peak {formatRateMbps(trend?.summary.peakRxMbps ?? 0)}
            </div>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-canvas)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <span style={{ width: 9, height: 9, borderRadius: '50%', background: COLOR_TX }} />
              Upload (TX)
            </div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: COLOR_TX, marginTop: 3 }}>
              {formatRateMbps(trend?.live?.txMbps ?? trend?.summary.avgTxMbps ?? 0)}
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Peak {formatRateMbps(trend?.summary.peakTxMbps ?? 0)}
            </div>
          </div>

          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-canvas)',
            }}
          >
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              Rata-rata Periode ({RANGE_OPTIONS.find((r) => r.value === range)?.label})
            </div>
            <div className="mono" style={{ fontSize: 18, fontWeight: 800, marginTop: 3 }}>
              {formatRateMbps(trend?.summary.avgTotalMbps ?? 0)}
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {trend?.summary.sampleCount ?? 0} titik data terekam
            </div>
          </div>
        </div>

        {/* Grafik Garis Multi-Seri (Biru Tua Total, Biru Muda Download RX, Oranye Upload TX) */}
        {loading && points.length === 0 ? (
          <div style={{ padding: '44px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            Mengambil data trafik real-time dari MikroTik...
          </div>
        ) : points.length === 0 ? (
          <div style={{ padding: '44px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            Belum ada sampel trafik untuk interface ini. Pilih router & interface VLAN 501 Metro di atas.
          </div>
        ) : (
          <div style={{ position: 'relative', width: '100%' }}>
            <svg
              ref={svgRef}
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              style={{
                width: '100%',
                height: 'auto',
                minHeight: 220,
                display: 'block',
                background: '#ffffff',
                borderRadius: 10,
                border: '1px solid var(--border-subtle)',
                cursor: 'crosshair',
              }}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {/* Grid Horizontal & Label Sumbu Y */}
              {chart.yTicks.map((tick, idx) => (
                <g key={idx}>
                  <line
                    x1={chart.padLeft}
                    y1={tick.y}
                    x2={chart.width - chart.padRight}
                    y2={tick.y}
                    stroke={idx === 0 ? '#cbd5e1' : '#eef2f6'}
                    strokeWidth={1}
                    strokeDasharray={idx === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={chart.padLeft - 8}
                    y={tick.y + 4}
                    textAnchor="end"
                    fontSize={10.5}
                    fill="#64748b"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {tick.val < 1 && tick.val > 0
                      ? `${Math.round(tick.val * 1000)}k`
                      : `${Number(tick.val.toFixed(tick.val >= 10 ? 0 : 1))}M`}
                  </text>
                </g>
              ))}

              {/* Label Waktu Sumbu X */}
              {chart.xTicks.map((tick) => (
                <text
                  key={tick.idx}
                  x={tick.x}
                  y={chart.height - 9}
                  textAnchor="middle"
                  fontSize={10.5}
                  fill="#64748b"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {tick.label}
                </text>
              ))}

              {/* 3 Garis Tren: Upload (Oranye), Download (Biru Muda), Total (Biru Tua) */}
              <polyline
                fill="none"
                stroke={COLOR_TX}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={chart.txPath}
              />
              <polyline
                fill="none"
                stroke={COLOR_RX}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={chart.rxPath}
              />
              <polyline
                fill="none"
                stroke={COLOR_TOTAL}
                strokeWidth={2.2}
                strokeLinejoin="round"
                strokeLinecap="round"
                points={chart.totalPath}
              />

              {/* Garis Panduan & Titik Hover */}
              {hoveredPoint && hoverIdx !== null && (
                <g>
                  <line
                    x1={chart.xAt(hoverIdx)}
                    y1={chart.padTop}
                    x2={chart.xAt(hoverIdx)}
                    y2={chart.height - chart.padBottom}
                    stroke="#94a3b8"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={chart.xAt(hoverIdx)}
                    cy={chart.yAt(hoveredPoint.totalMbps)}
                    r={4.2}
                    fill={COLOR_TOTAL}
                    stroke="#fff"
                    strokeWidth={1.5}
                  />
                  <circle
                    cx={chart.xAt(hoverIdx)}
                    cy={chart.yAt(hoveredPoint.rxMbps)}
                    r={4}
                    fill={COLOR_RX}
                    stroke="#fff"
                    strokeWidth={1.5}
                  />
                  <circle
                    cx={chart.xAt(hoverIdx)}
                    cy={chart.yAt(hoveredPoint.txMbps)}
                    r={4}
                    fill={COLOR_TX}
                    stroke="#fff"
                    strokeWidth={1.5}
                  />
                </g>
              )}
            </svg>

            {/* Tooltip Interaktif saat Hover */}
            {hoveredPoint && hoverIdx !== null && (
              <div
                style={{
                  position: 'absolute',
                  top: 12,
                  right: 16,
                  background: 'rgba(15, 23, 42, 0.92)',
                  color: '#f8fafc',
                  padding: '8px 12px',
                  borderRadius: 8,
                  fontSize: 12,
                  pointerEvents: 'none',
                  boxShadow: '0 6px 20px rgba(15,23,42,0.18)',
                  minWidth: 185,
                }}
              >
                <div className="mono" style={{ fontWeight: 700, marginBottom: 4, color: '#e2e8f0' }}>
                  {hoveredPoint.label}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
                  <span style={{ color: '#93c5fd' }}>● Total</span>
                  <strong className="mono">{formatRateMbps(hoveredPoint.totalMbps)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
                  <span style={{ color: COLOR_RX }}>● Download (RX)</span>
                  <strong className="mono">{formatRateMbps(hoveredPoint.rxMbps)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
                  <span style={{ color: '#fdba74' }}>● Upload (TX)</span>
                  <strong className="mono">{formatRateMbps(hoveredPoint.txMbps)}</strong>
                </div>
              </div>
            )}

            {/* Legenda Garis */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
                marginTop: 10,
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 14, height: 3, borderRadius: 2, background: COLOR_TOTAL }} />
                  Total Bandwidth (RX + TX)
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 14, height: 3, borderRadius: 2, background: COLOR_RX }} />
                  Download (RX)
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 14, height: 3, borderRadius: 2, background: COLOR_TX }} />
                  Upload (TX)
                </span>
              </div>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Arahkan kursor ke grafik untuk melihat detail per titik waktu
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
