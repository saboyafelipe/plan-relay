// When the pane opens, as pure functions: the rule per surface and the reading of what `$.ui.open` answered.
import type { Surface, UiOpenResult } from './mod-api';

/** What asks for the pane: the session starting, a surface attaching, or the person's command. */
export type Trigger = 'session.start' | 'session.attach' | 'command';

export interface OpenContext {
  trigger: Trigger;
  /** The surface of the event; null at a session start with nothing attached (`-p`, the Desktop app before it attaches). */
  surface: Surface | null;
  /** Whether `agent_plans/` exists at the session's root. */
  hasPlans: boolean;
}

/**
 * Whether to open the pane. On request (the command) always. By itself only where there are plans: the terminal at
 * the session start, the Desktop app when it attaches (its session starts with no surface). Never by itself in VS Code,
 * where the extension's panel already shows the plans, nor on a phone.
 */
export function shouldOpen({ trigger, surface, hasPlans }: OpenContext): boolean {
  if (trigger === 'command') return true;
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
