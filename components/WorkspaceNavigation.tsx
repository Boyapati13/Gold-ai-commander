import React from 'react';
import { Activity, Calculator, Gem } from 'lucide-react';
import type { NavSection } from '../types';

export const NAV_ITEMS = [
  { id: 'SIGNALS', label: 'Desk', short: 'Desk', icon: Activity },
  { id: 'RISK', label: 'Journal', short: 'Journal', icon: Calculator },
] as const satisfies readonly { id: NavSection; label: string; short: string; icon: React.ComponentType<{ className?: string }> }[];

export const BrandMark = () => (
  <span className="app-brand-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
    <Gem className="h-5 w-5" aria-hidden="true" />
  </span>
);

export function MobileNavigation({ activeSection, onSelect }: { activeSection: NavSection; onSelect: (id: NavSection) => void }) {
  return (
    <nav aria-label="Mobile workspace navigation" className="mobile-nav grid shrink-0 grid-cols-2 border-t border-white/[0.1] bg-[#10151b] lg:hidden">
      {NAV_ITEMS.map(({ id, label, short, icon: Icon }) => (
        <button key={id} type="button" aria-label={label} aria-current={activeSection === id ? 'page' : undefined}
          onClick={() => onSelect(id)} className="flex flex-col items-center justify-center gap-1 px-0.5 text-slate-400">
          <Icon className="h-[19px] w-[19px] shrink-0" />
          <span className="text-[10px] font-semibold leading-none">{short}</span>
        </button>
      ))}
    </nav>
  );
}
