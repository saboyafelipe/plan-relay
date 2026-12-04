import { describe, expect, it } from 'vitest';
import { stringsFor } from '@plan-relay/i18n';
import { planNotice } from './plan-notice';

const PT = stringsFor('pt-BR');

describe('planNotice', () => {
  it('no work running → simple notice', () => {
    const a = planNotice('conta', 'map', { running: 0, runOpen: false }, PT);
    expect(a.strong).toBe(false);
    expect(a.text).toContain('«conta»');
    expect(a.detail).toContain('lixo');
    expect(a.detail).not.toMatch(/andamento|corrida/);
  });

  it('delete trashes only the plan folder: there is no entry skill', () => {
    for (const status of [{ running: 0, runOpen: false }, { running: 1, runOpen: true }, undefined]) {
      const a = planNotice('conta', 'delete', status, PT);
      expect(a.detail).toContain('agent_plans/conta/');
      expect(a.detail).not.toMatch(/skill/);
    }
  });

  it('tasks in progress → strong notice with the count', () => {
    const one = planNotice('conta', 'map', { running: 1, runOpen: false }, PT);
    expect(one.strong).toBe(true);
    expect(one.detail).toContain('1 task em andamento');
    expect(one.detail).not.toContain('corrida');
    const three = planNotice('conta', 'delete', { running: 3, runOpen: false }, PT);
    expect(three.detail).toContain('3 tasks em andamento');
  });

  it('autopilot open → strong notice saying a run is open', () => {
    const a = planNotice('conta', 'delete', { running: 0, runOpen: true }, PT);
    expect(a.strong).toBe(true);
    expect(a.detail).toContain('corrida do piloto aberta');
  });

  it('both → strong notice with both', () => {
    const a = planNotice('conta', 'map', { running: 2, runOpen: true }, PT);
    expect(a.strong).toBe(true);
    expect(a.detail).toContain('2 tasks em andamento');
    expect(a.detail).toContain('corrida do piloto aberta');
  });

  it('state not read → strong notice that confirms nothing', () => {
    const a = planNotice('conta', 'delete', undefined, PT);
    expect(a.strong).toBe(true);
    expect(a.detail).toContain('Não foi possível ler o estado');
  });

  it('the title changes with the action', () => {
    expect(planNotice('conta', 'map', { running: 0, runOpen: false }, PT).text).toContain('já deu o plano');
    expect(planNotice('conta', 'delete', { running: 0, runOpen: false }, PT).text).toContain('Apagar o plano');
  });

  it('another place for the plan replaces the trash sentence in every variant', () => {
    const where = PT.t('mod.trash', 'conta');
    for (const status of [{ running: 0, runOpen: false }, { running: 1, runOpen: true }, undefined]) {
      const a = planNotice('conta', 'delete', status, PT, where);
      expect(a.detail).toContain('agent_plans/_trash/');
      expect(a.detail).not.toContain(PT.t('notice.trash', 'conta'));
    }
  });

  it('English by default', () => {
    expect(planNotice('demo', 'delete', { running: 0, runOpen: false }).text).toBe('Delete the plan "demo" (agent_plans/demo/)?');
  });
});
