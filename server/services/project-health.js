// Situação gerencial do projeto (Projetos → Resumo): compara o avanço das tarefas com o prazo já decorrido e aponta os motivos.
// Crítico: avanço muito abaixo do esperado ou fim previsto muito depois do original. Atenção: abaixo do esperado, fim adiado,
// muitas tarefas atrasadas ou sem atualização. Não iniciado: ainda não começou, então não é avaliado. Os limites ficam em Configurações.
// Só o cálculo, sem banco: os dados e os limites chegam de services/projects.js.
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);

// p: projeto · s: resumo das tarefas · sc: prazo pelas tarefas · last: dia da última movimentação · lim: limites · ref: hoje
export function projectHealth(p, s, sc, last, lim, ref) {
  const start = p.start_date || sc?.start || null;
  const end = p.end_date || sc?.end_original || sc?.end || null;
  const dated = !!(start && end && end >= start);
  const progress = s.total ? s.completion_pct ?? 0 : null;
  const expected = dated ? Math.round(Math.max(0, Math.min(1, daysBetween(start, ref) / Math.max(1, daysBetween(start, end)))) * 100) : null;
  const gap = expected !== null && progress !== null ? Math.round(expected - progress) : null;
  const idle = last ? Math.max(0, daysBetween(last, ref)) : null;
  // Ainda não começou: só a data de início interessa (já passou ou está por vir)
  if (p.not_started) {
    return { level: 'nao_iniciado', reasons: [], progress: null, expected: null, gap: null, slip: 0, idle_days: idle, undated: 0,
      start, end, end_forecast: sc?.end || null, starts_in: p.start_date ? daysBetween(ref, p.start_date) : null };
  }
  const pending = s.total > 0 && progress < 100;
  // Fim original = o cadastrado no projeto (sem ele, o prazo original das tarefas). Fim previsto = maior prazo das tarefas;
  // com tarefas pendentes, nunca antes de hoje
  const taskEnd = sc?.end || null, overdue = !!(pending && end && end < ref && (!taskEnd || taskEnd <= ref));
  const forecast = overdue ? ref : taskEnd;
  const slip = pending && end && forecast ? Math.max(0, daysBetween(end, forecast)) : 0;
  const reasons = [];
  const add = (kind, level, value) => reasons.push({ kind, level, value });
  if (gap !== null && gap >= lim.gap_attention) add('avanco', gap >= lim.gap_critical ? 'critico' : 'atencao', gap);
  if (slip > 0) add(overdue ? 'vencido' : 'fim', slip > lim.slip_critical ? 'critico' : 'atencao', slip);
  if (pending && s.late * 100 > lim.late_pct * s.total) add('atrasadas', 'atencao', s.late);
  if (pending && p.status !== 'pausado' && idle !== null && idle >= lim.idle_days) add('parado', 'atencao', idle);
  reasons.sort((a, b) => (a.level === b.level ? 0 : a.level === 'critico' ? -1 : 1));
  const level = reasons.some(r => r.level === 'critico') ? 'critico' : reasons.length ? 'atencao' : gap === null ? 'sem_prazo' : 'no_rumo';
  return { level, reasons, progress, undated: s.uncounted?.no_due || 0, expected, gap, slip, idle_days: idle, start, end, end_forecast: forecast };
}
