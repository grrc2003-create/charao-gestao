// Projeto não iniciado: início previsto no futuro ou situação Planejamento, sem nenhuma atividade com avanço.
// Enquanto não começa, as atividades dele aparecem nas listas, mas não contam nos indicadores nem como atrasadas.
// Áreas internas são contínuas: contam sempre.
import { all, one } from '../db.js';

const todaySP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Atividade com avanço: começou, foi entregue, tem percentual ou item de check-list respondido
export const PROGRESS_SQL = alias => `(${alias}.status <> 'aberta' OR ${alias}.started_at IS NOT NULL OR ${alias}.delivered_at IS NOT NULL OR ${alias}.claimed_done_date IS NOT NULL
  OR COALESCE(${alias}.progress_pct, 0) > 0 OR EXISTS (SELECT 1 FROM checklist_items pci WHERE pci.task_id = ${alias}.id AND pci.result IS NOT NULL))`;

const SQL = `SELECT p.id FROM projects p WHERE COALESCE(p.kind, 'obra') <> 'interno'
  AND (p.status = 'planejamento' OR (p.status IN ('em_andamento','pausado') AND p.start_date > ?))
  AND NOT EXISTS (SELECT 1 FROM tasks pt WHERE pt.project_id = p.id AND pt.cancelled_at IS NULL AND ${PROGRESS_SQL('pt')})`;

export const notStartedProjects = () => new Set(all(SQL, todaySP()).map(r => r.id));
export const isNotStarted = projectId => !!one(`${SQL} AND p.id = ?`, todaySP(), projectId);

// Marca nas tarefas se o projeto delas ainda não começou (ver countsInIndicators e effectiveStatus)
export function markNotStarted(rows) {
  if (!rows.length) return rows;
  const ids = notStartedProjects();
  for (const t of rows) t.project_not_started = ids.has(t.project_id) ? 1 : 0;
  return rows;
}
