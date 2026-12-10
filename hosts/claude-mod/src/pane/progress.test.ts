import { stringsFor } from '@plan-relay/i18n';
import type { Elements } from '../mod-api';
import { byType, fakeElements, nodeOf, textOf, type UiNode } from '../testing/ui';
import { BAR_UNITS, BAR_WIDTH, barSegments, hasSvg, phaseRing, planBar, RING_SIZE, ringFigure } from './progress';

const graphic = fakeElements();
const { Svg: _svg, ...terminal } = graphic;
const en = stringsFor('en');
const pt = stringsFor('pt-BR');

/** A plan name that would break the markup if it ever reached it. */
const HOSTILE = 'recipes"/><script>alert(1)</script>';

const svgOf = (tree: UiNode): UiNode => {
  const [svg] = byType(tree, 'Svg');
  if (svg === undefined) throw new Error('no Svg');
  return svg;
};
const sourceOf = (tree: UiNode): string => String(svgOf(tree).props.source);

/** The widths of the `<rect>` drawn inside the clip, in order, the track first, in percent of the bar. */
function rects(source: string): { x: number; width: number; fill: string }[] {
  const out: { x: number; width: number; fill: string }[] = [];
  // The clip path's own rect is the shape, not a segment: start after it.
  let at = source.indexOf('<rect ', Math.max(0, source.indexOf('</clipPath>')));
  while (at >= 0) {
    const end = source.indexOf('/>', at);
    const tag = source.slice(at, end);
    const attr = (name: string) => {
      const i = tag.indexOf(` ${name}="`);
      return i < 0 ? '' : tag.slice(i + name.length + 3, tag.indexOf('"', i + name.length + 3));
    };
    const percent = (v: string) => Number(v.replace(/%$/, ''));
    out.push({ x: percent(attr('x') || '0'), width: percent(attr('width')), fill: attr('fill') });
    at = source.indexOf('<rect ', end);
  }
  return out;
}

describe('hasSvg', () => {
  it('reads the table of elements, not the surface name: a graphical table has Svg, the terminal one does not', () => {
    expect(hasSvg(graphic)).toBe(true);
    expect(hasSvg(terminal as Elements)).toBe(false);
  });
});

describe('barSegments', () => {
  it('stacks the states present in the legend order, and the segments add up to the width', () => {
    const segs = barSegments({ blocked: 1, done: 8, owner: 3, 'in-progress': 2, available: 4 }, 18, BAR_UNITS);
    expect(segs.map((s) => s.group)).toEqual(['done', 'in-progress', 'owner', 'blocked', 'available']);
    expect(segs.reduce((sum, s) => sum + s.width, 0)).toBe(BAR_UNITS);
    for (let i = 1; i < segs.length; i++) expect(segs[i]?.x).toBe((segs[i - 1]?.x ?? 0) + (segs[i - 1]?.width ?? 0));
  });

  it.each([
    [{ done: 1, 'in-progress': 1, owner: 1 }, 3],
    [{ done: 1, draft: 6 }, 7],
    [{ done: 5, available: 2, blocked: 4 }, 11],
  ])('adds up to the width whatever the rounding (%o of %i)', (counts, total) => {
    expect(barSegments(counts, total, 160).reduce((sum, s) => sum + s.width, 0)).toBe(160);
  });

  it('leaves out cancelled, abandoned and invalid, and leaves the rest of the total to the track', () => {
    const segs = barSegments({ done: 1, cancelled: 5, invalid: 1 }, 4, 100);
    expect(segs).toEqual([{ group: 'done', x: 0, width: 25 }]);
  });

  it('draws nothing for an empty plan and takes a bad count as zero', () => {
    expect(barSegments({}, 0, 100)).toEqual([]);
    expect(barSegments({ done: -2, owner: Number.NaN }, 3, 100)).toEqual([]);
  });

  it('never goes past the width when the counts exceed the total', () => {
    const segs = barSegments({ done: 4, owner: 4 }, 4, 100);
    expect(segs.reduce((sum, s) => sum + s.width, 0)).toBe(100);
  });
});

describe('planBar', () => {
  const data = (counts: Record<string, number>, done: number, total: number, pct: number) => ({
    key: `progress:${HOSTILE}`,
    counts,
    done,
    total,
    pct,
    text: `${HOSTILE} today's text`,
  });

  it('with Svg, draws the thin bar at a fixed width, «done/total» beside it on the same line', () => {
    const tree = nodeOf(planBar(graphic, en, data({ done: 2, 'in-progress': 1 }, 2, 5, 40)));
    const svg = svgOf(tree);
    // A fixed width: on the Desktop an Svg with none stopped at half the card and pushed the count to the next line.
    expect(svg.props.width).toBe(BAR_WIDTH);
    expect(svg.props.height).toBe(6);
    expect(tree.props).toMatchObject({ flexDirection: 'row', flexShrink: 0 });
    expect(tree.children).toContain(svg);
    const [count] = byType(tree, 'Text');
    expect(textOf(count ?? '')).toBe('2/5');
    expect(count?.props).toMatchObject({ tabular: true });
  });

  it('draws the markup at the same fixed width, its segments in percent, with no viewBox', () => {
    const source = sourceOf(nodeOf(planBar(graphic, en, data({ done: 2, 'in-progress': 1 }, 2, 5, 40))));
    expect(source.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${BAR_WIDTH}" height="6">`)).toBe(true);
    expect(source).not.toContain('viewBox');
    expect(source).not.toContain('preserveAspectRatio');
    expect(source).toContain('rx="3"');
  });

  it('with nothing done, draws only the track', () => {
    const r = rects(sourceOf(nodeOf(planBar(graphic, en, data({ available: 3 }, 0, 3, 0)))));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ x: 0, width: 100, fill: '#8883' });
  });

  it('with part done, colors done, running and waiting on you, and the uncolored states stay track', () => {
    const r = rects(sourceOf(nodeOf(planBar(graphic, en, data({ done: 8, 'in-progress': 2, owner: 3, blocked: 5 }, 8, 18, 44)))));
    expect(r.map((x) => x.fill)).toEqual(['#8883', '#7fb685', '#7aa7d9', '#e0ad4e']);
    expect(r[1]).toMatchObject({ x: 0 });
    expect(r[2]?.x).toBe(r[1]?.width);
    expect(r[1]?.width).toBe(44.4);
  });

  it('with everything done, fills the whole width with done', () => {
    const r = rects(sourceOf(nodeOf(planBar(graphic, en, data({ done: 12 }, 12, 12, 100)))));
    expect(r[1]).toMatchObject({ x: 0, width: 100, fill: '#7fb685' });
  });

  it('says the progress in words in the alt, in both languages', () => {
    const d = data({ done: 8, 'in-progress': 2, owner: 3 }, 8, 18, 44);
    expect(svgOf(nodeOf(planBar(graphic, en, d))).props.alt).toBe('Plan progress: 8 of 18 done, 44%, 2 in progress, 3 on you');
    expect(svgOf(nodeOf(planBar(graphic, pt, d))).props.alt).toBe(
      'Progresso do plano: 8 de 18 concluídas, 44%, 2 em andamento, 3 com você',
    );
  });

  it('keeps every text out of the source: it is made of numbers and fixed markup only', () => {
    const source = sourceOf(nodeOf(planBar(graphic, en, data({ done: 3, owner: 1, draft: 2 }, 3, 6, 50))));
    expect(source).not.toContain('recipes');
    expect(source).not.toContain('script');
    expect(source.replace(/[\d.]+/g, '0')).toMatch(/^[a-z0-9<>/="#:.()% -]*$/i);
  });

  it('without Svg, falls back to the text of today', () => {
    const tree = nodeOf(planBar(terminal, en, data({ done: 2 }, 2, 5, 40)));
    expect(byType(tree, 'Svg')).toEqual([]);
    expect(textOf(tree)).toBe(`${HOSTILE} today's text`);
  });
});

describe('phaseRing', () => {
  const data = (done: number, total: number) => ({ key: `ring:${HOSTILE}`, done, total, glyph: '◐' });

  it('with Svg, draws the ring at the size of a line of text and «done/total» beside it', () => {
    const tree = nodeOf(phaseRing(graphic, en, data(2, 4)));
    expect(svgOf(tree).props).toMatchObject({ width: RING_SIZE, height: RING_SIZE });
    const [count] = byType(tree, 'Text');
    expect(textOf(count ?? '')).toBe('2/4');
  });

  it('with nothing done, draws only the track circle', () => {
    const source = sourceOf(nodeOf(phaseRing(graphic, en, data(0, 5))));
    expect(source.match(/<circle /g)).toHaveLength(1);
    expect(source).toContain('stroke="#8884"');
  });

  it('with part done, draws an arc as long as the part, from the top', () => {
    const source = sourceOf(nodeOf(phaseRing(graphic, en, data(1, 2))));
    expect(source.match(/<circle /g)).toHaveLength(2);
    const circumference = 2 * Math.PI * 5.5;
    expect(source).toContain(`stroke-dasharray="${(circumference / 2).toFixed(2)} ${circumference.toFixed(2)}"`);
    expect(source).toContain('rotate(-90 7 7)');
    expect(source).toContain('stroke="#7fb685"');
  });

  it('with everything done, closes the circle in the done color', () => {
    const source = sourceOf(nodeOf(phaseRing(graphic, en, data(3, 3))));
    expect(source.match(/<circle /g)).toHaveLength(2);
    expect(source).not.toContain('stroke-dasharray');
    expect(source).toContain('stroke="#7fb685"');
  });

  it('says the progress in words in the alt, in both languages', () => {
    expect(svgOf(nodeOf(phaseRing(graphic, en, data(2, 4)))).props.alt).toBe('Phase progress: 2 of 4 done');
    expect(svgOf(nodeOf(phaseRing(graphic, pt, data(2, 4)))).props.alt).toBe('Progresso da fase: 2 de 4 concluídas');
  });

  it('keeps every text out of the source', () => {
    const source = sourceOf(nodeOf(phaseRing(graphic, en, data(1, 3))));
    expect(source).not.toContain('recipes');
    expect(source).not.toContain('◐');
    expect(source.replace(/[\d.]+/g, '0')).toMatch(/^[a-z0-9<>/="#:.() -]*$/i);
  });

  it('without Svg, falls back to the glyph of today and the count', () => {
    const tree = nodeOf(phaseRing(terminal, en, data(2, 4)));
    expect(byType(tree, 'Svg')).toEqual([]);
    expect(byType(tree, 'Text').map(textOf)).toEqual(['◐', '2/4']);
  });
});

describe('ringFigure', () => {
  const data = (done: number, total: number) => ({ done, total, glyph: '◐' });

  it('with Svg, is the ring alone, with its alt and no count beside it', () => {
    const tree = nodeOf(ringFigure(graphic, en, data(2, 4)));
    expect(tree.type).toBe('Svg');
    expect(tree.props).toMatchObject({ width: RING_SIZE, height: RING_SIZE, alt: 'Phase progress: 2 of 4 done' });
    expect(tree.props.source).toBe(sourceOf(nodeOf(phaseRing(graphic, en, { ...data(2, 4), key: 'k' }))));
  });

  it('without Svg, is the glyph of today alone', () => {
    const tree = nodeOf(ringFigure(terminal, en, data(2, 4)));
    expect(tree.type).toBe('Text');
    expect(textOf(tree)).toBe('◐');
  });
});
