// When the pane opens, as pure functions: the rule per surface and the reading of what `$.ui.open` answered.
import type { Surface, UiOpenResult } from './mod-api';

/** What asks for the pane: the session starting, a surface attaching, the person's command or the band's button. */
export type Trigger = 'session.start' | 'session.attach' | 'command' | 'button';

export interface OpenContext {
  trigger: Trigger;
  /** The surface of the event; null at a session start with nothing attached (`-p`, the Desktop app before it attaches). */
  surface: Surface | null;
  /** Whether `agent_plans/` exists at the session's root. */
  hasPlans: boolean;
}

/**
 * Whether to open the pane. On request (the command or the button) always. By itself only where there are plans: the terminal at
 * the session start, the Desktop app when it attaches (its session starts with no surface). Never by itself in VS Code,
 * where the extension's panel already shows the plans, nor on a phone.
 */
export function shouldOpen({ trigger, surface, hasPlans }: OpenContext): boolean {
  if (trigger === 'command' || trigger === 'button') return true;
  if (!hasPlans) return false;
  if (trigger === 'session.start') return surface === 'terminal';
  return surface === 'desktop';
}

/** How `$.ui.open` settled. */
export type OpenSettled = { ok: true; value: UiOpenResult } | { ok: false; error: unknown };

/** What became of an open: drawn, waiting for a surface or a wider terminal, or refused (no surface at all). */
export type OpenOutcome = { kind: 'placed' } | { kind: 'waiting'; reason: string } | { kind: 'refused'; reason: string };

export function outcomeOf(settled: OpenSettled): OpenOutcome {
  if (!settled.ok) return { kind: 'refused', reason: settled.error instanceof Error ? settled.error.message : String(settled.error) };
  return settled.value.isPlaced ? { kind: 'placed' } : { kind: 'waiting', reason: settled.value.reason };
}

export interface ReopenContext {
  /** The surface the band is drawn on. */
  surface: Surface;
  /** Whether the pane is drawn in this session. */
  isPaneOpen: boolean;
  /** Whether a survey holds the band, which a hook yields to. */
  hasSurvey: boolean;
  /** Whether `agent_plans/` exists at the session's root. */
  hasPlans: boolean;
}

/**
 * Whether the band above the prompt shows the button that reopens the pane: on the Desktop app alone, where no menu of
 * the app can open a plugin's pane, while the pane is closed, the project has plans and no survey holds the band. The
 * terminal keeps its band for the surveys, and `/plan-relay-panel` reopens the pane everywhere.
 */
export function showsReopen({ surface, isPaneOpen, hasSurvey, hasPlans }: ReopenContext): boolean {
  return surface === 'desktop' && !isPaneOpen && !hasSurvey && hasPlans;
}
