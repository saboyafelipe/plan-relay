// Every measure and color the preview imitates, in one place, so calibrating against what a surface really draws
// touches this file only. The values are an approximation of the Desktop and of Claude Code's terminal themes, not
// their real tables: the structure of the tree is exact, the finish is close.
import type { Surface, ThemeKey } from '../../src/mod-api';

export type Step = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

/** What a spacing step measures on a graphical surface (CSS pixels) and on the terminal (cells). */
export const STEP_PX: Readonly<Record<Step, number>> = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const STEP_CELLS: Readonly<Record<Step, number>> = { xs: 1, sm: 1, md: 2, lg: 3, xl: 4 };

export type Theme = 'dark' | 'light';

/** The theme keys as CSS colors, per theme: close to Claude Code's own dark and light themes. */
export const THEME_COLORS: Readonly<Record<Theme, Readonly<Record<ThemeKey, string>>>> = {
  dark: {
    text: '#ecebe6',
    inverseText: '#1f1e1d',
    inactive: '#999999',
    subtle: '#505050',
    suggestion: '#b1b9f9',
    remember: '#b1b9f9',
    success: '#4eba65',
    error: '#ff6b80',
    warning: '#ffc107',
    merged: '#af87ff',
    claude: '#d77757',
    permission: '#b1b9f9',
    planMode: '#48968c',
    autoAccept: '#af87ff',
    promptBorder: '#888888',
    bashBorder: '#fd5db1',
    ide: '#4782c8',
    diffAdded: '#225c2b',
    diffRemoved: '#7a2936',
    diffAddedDimmed: '#47584a',
    diffRemovedDimmed: '#69484d',
    diffAddedWord: '#38a660',
    diffRemovedWord: '#b3596b',
  },
  light: {
    text: '#1f1e1d',
    inverseText: '#faf9f5',
    inactive: '#666666',
    subtle: '#afafaf',
    suggestion: '#5769f7',
    remember: '#0000ff',
    success: '#2c7a39',
    error: '#ab2b3f',
    warning: '#966c1e',
    merged: '#8700ff',
    claude: '#d77757',
    permission: '#5769f7',
    planMode: '#006666',
    autoAccept: '#8700ff',
    promptBorder: '#999999',
    bashBorder: '#ff0087',
    ide: '#4782c8',
    diffAdded: '#69db7c',
    diffRemoved: '#ffa8b4',
    diffAddedDimmed: '#c7e1cb',
    diffRemovedDimmed: '#fdd2d8',
    diffAddedWord: '#2f9d44',
    diffRemovedWord: '#d1454b',
  },
};

/** The surface's own colors around the theme keys: the pane, the lines, the buttons, the fields (from the approved mockup). */
export const SURFACE_COLORS: Readonly<Record<Theme, Readonly<Record<string, string>>>> = {
  dark: {
    pane: '#1f1e1d',
    dim: '#a09e96',
    line: 'rgba(255,255,255,.08)',
    btn: '#3a3936',
    'btn-text': '#ecebe6',
    primary: '#ecebe6',
    'primary-text': '#1f1e1d',
    field: 'rgba(136,136,136,.13)',
    accent: '#d97757',
  },
  light: {
    pane: '#faf9f5',
    dim: '#6b6962',
    line: 'rgba(0,0,0,.09)',
    btn: '#e9e6dc',
    'btn-text': '#1f1e1d',
    primary: '#1f1e1d',
    'primary-text': '#faf9f5',
    field: 'rgba(136,136,136,.13)',
    accent: '#c15f3c',
  },
};

/** Font sizes of the five steps on a graphical surface, in CSS pixels; the terminal has one size. */
export const SIZE_PX = { caption: 11.5, footnote: 12, body: 13, heading: 13.5, title: 15 } as const;

export const WEIGHTS = { regular: 400, medium: 500, semibold: 600, bold: 700 } as const;

/** The Desktop's fixed field width, which no prop changes (seen in the gallery). */
export const INPUT_WIDTH_PX = 190;

export const FONTS = {
  ui: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
} as const;

export const graphical = (surface: Surface): boolean => surface !== 'terminal';
