-- Cotações: subtarefa criada para o item na tarefa vinculada ao mapa (só quando a pessoa responde "Sim" ao incluir o item).
-- Excluir o item não exclui a tarefa. Migração apenas aditiva.
CREATE TABLE quote_item_tasks (
  item_id    INTEGER NOT NULL REFERENCES quote_items(id) ON DELETE CASCADE,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (item_id, task_id)
);
CREATE INDEX idx_quote_item_tasks_task ON quote_item_tasks(task_id);
