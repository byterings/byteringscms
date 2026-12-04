'use client';

import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api-client';
import { keys } from './queries';
import { useSession } from './session';

export type ThemeMode = 'light' | 'dark';

interface ThemeContextValue {
  mode: ThemeMode;
  toggleMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const THEME_MODE_KEY = 'bytecontent-theme-mode';
const DEFAULT_BRAND = '#5b3df0';
const LUMINANCE_WEIGHTS = [0.2126, 0.7152, 0.0722] as const;
const SHADE_STEPS = [
  ['50', 'white', 0.95],
  ['100', 'white', 0.9],
  ['200', 'white', 0.8],
  ['300', 'white', 0.65],
  ['400', 'white', 0.4],
  ['500', 'white', 0.2],
  ['600', 'base', 0],
  ['700', 'black', 0.16],
  ['800', 'black', 0.32],
  ['900', 'black', 0.48],
  ['950', 'black', 0.64],
] as const;

function mixColor(color: string, target: 'white' | 'black' | 'base', amount: number): string {
  if (target === 'base') return color;
  const source = color
    .slice(1)
    .match(/.{2}/g)
    ?.map((part) => Number.parseInt(part, 16));
  if (!source || source.length !== 3) return DEFAULT_BRAND;
  const end = target === 'white' ? 255 : 0;
  return `#${source
    .map((channel) =>
      Math.round(channel + (end - channel) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

function applyBrandColor(color: string): void {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = DEFAULT_BRAND;
  const channels = color
    .slice(1)
    .match(/.{2}/g)
    ?.map((part) => Number.parseInt(part, 16) / 255);
  const luminance = channels?.reduce((sum, channel, index) => {
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + linear * (LUMINANCE_WEIGHTS[index] ?? 0);
  }, 0);
  const whiteContrast = 1.05 / ((luminance ?? 0) + 0.05);
  document.documentElement.style.setProperty(
    '--color-brand-foreground',
    whiteContrast >= 4.5 ? '#ffffff' : '#111827',
  );
  for (const [shade, target, amount] of SHADE_STEPS) {
    document.documentElement.style.setProperty(
      `--color-brand-${shade}`,
      mixColor(color, target, amount),
    );
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const [mode, setMode] = useState<ThemeMode>('light');
  const modeKey = session?.user.id ? `${THEME_MODE_KEY}:${session.user.id}` : null;
  const [loadedModeKey, setLoadedModeKey] = useState<string | null>(null);
  const theme = useQuery({
    queryKey: keys.tenantTheme(session?.activeTenant?.id ?? ''),
    enabled: !!session?.activeTenant,
    queryFn: async () =>
      (await api.request<{ data: { themeColor: string } }>('/tenant/theme')).data,
  });

  useEffect(() => {
    if (!modeKey) {
      document.documentElement.dataset.theme = 'light';
      return;
    }
    if (loadedModeKey !== modeKey) {
      setLoadedModeKey(modeKey);
      const saved = window.localStorage.getItem(modeKey);
      const initialMode = saved === 'dark' ? 'dark' : 'light';
      setMode(initialMode);
      document.documentElement.dataset.theme = initialMode;
      return;
    }
    document.documentElement.dataset.theme = mode;
    window.localStorage.setItem(modeKey, mode);
  }, [loadedModeKey, mode, modeKey]);

  useEffect(() => {
    applyBrandColor(theme.data?.themeColor ?? DEFAULT_BRAND);
  }, [theme.data?.themeColor, session?.activeTenant?.id]);

  const value = useMemo(
    () => ({
      mode,
      toggleMode: () => setMode((current) => (current === 'light' ? 'dark' : 'light')),
    }),
    [mode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside ThemeProvider');
  return value;
}
