// The progress pieces: the thin bar stacked by state for a plan and the ring for a phase, each an Svg with «done/total»
// beside it, and today's text where the surface has no Svg (the terminal).
//
// The SVG is built from numbers only (counts and the measures worked out from them): no text from a plan reaches the
// markup. Its colors are raw mid tones that read on both themes, because the mod does not know the theme and an SVG
// drawn as an image does not inherit `currentColor`. The state never depends on the color alone: the count beside the
// figure and the `alt` say it all.
import type { Strings } from '@plan-relay/i18n';
import type { CountByGroup, TaskGroup } from '@plan-relay/panel/model';
import type { Elements, GraphicElements, RenderElement } from '../mod-api';

/**
 * The units the bar's segments are worked out in: per mille of its width, drawn as percents with one decimal. The bar has
 * no width of its own: the surface gives the image the width of its slot, the card's less the count beside it.
 */
export const BAR_UNITS = 1000;
const BAR_HEIGHT = 6;

/** The ring's size in CSS pixels, the height of a line of text. */
export const RING_SIZE = 14;
const RING_RADIUS = 5.5;
const RING_STROKE = 2;

/** The track of the bar and of the ring: the gallery's translucent grays, the ring's a step stronger for a thin stroke. */
const BAR_TRACK = '#8883';
const RING_TRACK = '#8884';

/** The states of the bar, in order; cancelled, abandoned and invalid do not go in. */
const BAR_STATES: readonly TaskGroup[] = ['done', 'in-progress', 'owner', 'blocked', 'draft', 'available'];

/** The colored states, the theme keys of the glyphs (success, suggestion, warning) in mid tones; the rest stays track. */
const BAR_COLORS: Partial<Record<TaskGroup, string>> = { done: '#7fb685', 'in-progress': '#7aa7d9', owner: '#e0ad4e' };
const DONE_COLOR = '#7fb685';

const SVG_OPEN = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;

export interface Segment {
  group: TaskGroup;
  x: number;
  width: number;
}

export interface PlanBarData {
  key: string;
  counts: CountByGroup;
  done: number;
  total: number;
  pct: number;
  /** What a surface without Svg shows instead: the progress text of today. */
  text: string;
}

export interface PhaseRingData {
  key: string;
  done: number;
  total: number;
  /** What a surface without Svg shows before the count: the phase glyph of today. */
  glyph: string;
}

/** Whether the surface's table has `Svg`: the terminal's does not. Read from the table `$.ui.resolve` gives, not the surface name. */
export function hasSvg(el: Elements): el is GraphicElements {
  return 'Svg' in el;
}

/** A count as a whole number of at least zero: anything else counts as none. */
function whole(n: number | undefined): number {
  return n !== undefined && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * The bar's segments, one per state present, in the legend order. Each edge is the rounded running sum, so the segments
 * meet with no gap and, when the states cover the total, add up to the whole width. What the states leave of the total
 * stays track.
 */
export function barSegments(counts: CountByGroup, total: number, width: number): Segment[] {
  const states = BAR_STATES.map((group) => ({ group, n: whole(counts[group]) })).filter((s) => s.n > 0);
  const sum = states.reduce((acc, s) => acc + s.n, 0);
  const base = Math.max(whole(total), sum);
  if (base === 0) return [];
  const out: Segment[] = [];
  let running = 0;
  for (const s of states) {
    const x = Math.round((running * width) / base);
    running += s.n;
    out.push({ group: s.group, x, width: Math.round((running * width) / base) - x });
  }
  return out;
}

/** The figure and the count beside it, in a row that never shrinks. */
function withCount(el: Elements, key: string, figure: RenderElement, done: number, total: number): RenderElement {
  return el.Box({
    key,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    flexShrink: 0,
    children: [figure, el.Text({ dimColor: true, size: 'caption', tabular: true, children: `${done}/${total}` })],
  });
}

/** Per mille as a percent with one decimal at most: 444 is `44.4%`. */
const percent = (units: number): string => `${units / 10}%`;

/**
 * The bar in percents of its own width and no viewBox: stretched to any width, the round ends keep their radius in
 * pixels, where a viewBox stretched with `preserveAspectRatio="none"` would flatten them.
 */
function barSource(counts: CountByGroup, total: number): string {
  const segments = barSegments(counts, total, BAR_UNITS).flatMap((s) => {
    const fill = BAR_COLORS[s.group];
    return fill === undefined ? [] : [`<rect x="${percent(s.x)}" width="${percent(s.width)}" height="${BAR_HEIGHT}" fill="${fill}"/>`];
  });
  const radius = BAR_HEIGHT / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${BAR_HEIGHT}">` +
    `<clipPath id="c"><rect width="100%" height="${BAR_HEIGHT}" rx="${radius}"/></clipPath>` +
    `<g clip-path="url(#c)"><rect x="0" width="100%" height="${BAR_HEIGHT}" fill="${BAR_TRACK}"/>${segments.join('')}</g></svg>`
  );
}

/** The plan's progress in words: done of total, the percent, and how many of each other state present. */
function barAlt(x: Strings, d: PlanBarData): string {
  const others = BAR_STATES.filter((g) => g !== 'done' && whole(d.counts[g]) > 0).map((g) => `${whole(d.counts[g])} ${x.t(`group.${g}`)}`);
  return [x.t('progress.barAlt', whole(d.done), whole(d.total), whole(d.pct)), ...others].join(', ');
}

/**
 * The plan's bar: the thin bar stacked by state across the card, in a slot that grows into what «done/total» leaves; without
 * Svg, the text of today.
 */
export function planBar(el: Elements, x: Strings, d: PlanBarData): RenderElement {
  if (!hasSvg(el)) return el.Text({ key: d.key, dimColor: true, wrap: 'wrap', children: d.text });
  const svg = el.Svg({ source: barSource(d.counts, d.total), alt: barAlt(x, d), height: BAR_HEIGHT });
  return el.Box({
    key: d.key,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 1,
    children: [
      el.Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [svg] }),
      el.Text({ dimColor: true, size: 'caption', tabular: true, children: `${whole(d.done)}/${whole(d.total)}` }),
    ],
  });
}

function ringSource(done: number, total: number): string {
  const c = RING_SIZE / 2;
  const circle = (stroke: string, extra: string) =>
    `<circle cx="${c}" cy="${c}" r="${RING_RADIUS}" fill="none" stroke="${stroke}" stroke-width="${RING_STROKE}"${extra}/>`;
  const track = circle(RING_TRACK, '');
  let arc = '';
  if (total > 0 && done >= total) arc = circle(DONE_COLOR, '');
  else if (total > 0 && done > 0) {
    const circumference = 2 * Math.PI * RING_RADIUS;
    const dash = `${((circumference * done) / total).toFixed(2)} ${circumference.toFixed(2)}`;
    arc = circle(DONE_COLOR, ` stroke-linecap="round" stroke-dasharray="${dash}" transform="rotate(-90 ${c} ${c})"`);
  }
  return `${SVG_OPEN(RING_SIZE, RING_SIZE)}${track}${arc}</svg>`;
}

/**
 * The phase's ring alone, with no count: a track circle and an arc of the done part, from the top; without Svg, the glyph
 * of today. A section row leads with it and keeps «done/total» in its own right column.
 */
export function ringFigure(el: Elements, x: Strings, d: Omit<PhaseRingData, 'key'>): RenderElement {
  const done = whole(d.done);
  const total = whole(d.total);
  return hasSvg(el)
    ? el.Svg({ source: ringSource(done, total), alt: x.t('progress.ringAlt', done, total), width: RING_SIZE, height: RING_SIZE })
    : el.Text({ dimColor: true, children: d.glyph });
}

/** The phase's ring and «done/total» beside it; without Svg, the glyph of today and the count. */
export function phaseRing(el: Elements, x: Strings, d: PhaseRingData): RenderElement {
  return withCount(el, d.key, ringFigure(el, x, d), whole(d.done), whole(d.total));
}
