import React from 'react';
import { AppShell } from '@/components/AppShell';
import { MobileIosShell } from '@/components/MobileIosShell';

export default function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AppShell>{children}</AppShell>
      <MobileIosShell />
    </>
  );
}
