import { IsolirMode, RouterProtocol } from '@prisma/client';

export interface RouterConnectionConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  protocol: RouterProtocol;
  username: string;
  password: string;
  isolirProfile: string;
  isolirMode: IsolirMode;
}

export interface RouterSystemResource {
  version: string;
  boardName: string;
  cpuLoad: number;
  freeMemoryBytes: number;
  totalMemoryBytes: number;
  uptime: string;
}

export interface PppProfile {
  id: string;
  name: string;
  localAddress?: string;
  remoteAddress?: string;
  rateLimit?: string;
}

export interface PppSecret {
  id: string;
  name: string;
  password?: string;
  service: string;
  profile: string;
  disabled: boolean;
  comment?: string;
}

export interface PppActiveSession {
  id: string;
  name: string;
  service: string;
  address: string;
  callerId?: string;
  uptime: string;
  encoding?: string;
}

export interface RouterInterface {
  id: string;
  name: string;
  type: string;
  running: boolean;
  disabled: boolean;
  comment?: string;
}

export interface InterfaceTrafficSnapshot {
  interfaceName: string;
  rxBps: number;
  txBps: number;
  totalBps: number;
  rxPacketsPerSec?: number;
  txPacketsPerSec?: number;
  sampledAt: string;
}

export interface MikrotikAdapter {
  testConnection(): Promise<RouterSystemResource>;
  listProfiles(): Promise<PppProfile[]>;
  listSecrets(): Promise<PppSecret[]>;
  upsertSecret(input: {
    secretId?: string | null;
    name: string;
    password: string;
    profile: string;
    disabled?: boolean;
    comment?: string;
  }): Promise<PppSecret>;
  updateSecretAccess(input: {
    secretId?: string | null;
    name: string;
    profile?: string;
    disabled?: boolean;
  }): Promise<PppSecret>;
  listActiveSessions(): Promise<PppActiveSession[]>;
  kickActiveSession(username: string): Promise<{ kickedCount: number }>;
  deleteSecret(input: {
    secretId?: string | null;
    name: string;
  }): Promise<{ deleted: boolean; kickedCount: number }>;
  listInterfaces(): Promise<RouterInterface[]>;
  monitorInterfaceTraffic(interfaceName: string): Promise<InterfaceTrafficSnapshot>;
}
