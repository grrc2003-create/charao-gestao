-- Mais de um responsável por tarefa. O responsável principal continua em tasks.assignee_id; aqui ficam os demais.
-- Nenhuma tarefa existente muda: sem linhas nesta tabela, a tarefa tem só o responsável de sempre.
CREATE TABLE task_assignees (
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (task_id, user_id)
);
CREATE INDEX idx_task_assignees_user ON task_assignees(user_id);

-- Tarefas recorrentes: os demais responsáveis do molde passam para cada ocorrência gerada
CREATE TABLE recurrence_assignees (
  recurrence_id INTEGER NOT NULL REFERENCES recurrences(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (recurrence_id, user_id)
);
CREATE INDEX idx_recurrence_assignees_user ON recurrence_assignees(user_id);
