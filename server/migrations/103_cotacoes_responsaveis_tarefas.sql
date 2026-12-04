-- Cotações: responsáveis por item (nenhum = item sem responsável) e tarefas vinculadas ao mapa de cotações do projeto
-- (a tarefa do mapa tem uma subtarefa por responsável). Migração apenas aditiva.
CREATE TABLE quote_item_owners (
  item_id    INTEGER NOT NULL REFERENCES quote_items(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (item_id, user_id)
);
CREATE INDEX idx_quote_item_owners_user ON quote_item_owners(user_id);

CREATE TABLE quote_task_links (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, task_id)
);
CREATE INDEX idx_quote_task_links_task ON quote_task_links(task_id);
