-- Mês que a atualização do Mais Controle já passou: despesa sem pagamento vira "não ocorreu" (finance_items.source = 'maiscontrole-auto').
-- synced_at: quando a busca foi aplicada nas tarefas (a última aplicada diz até que mês está fechado).
ALTER TABLE ext_fetches ADD COLUMN synced_at TEXT;
UPDATE ext_fetches SET synced_at = fetched_at WHERE row_count > 0;
-- Valor de mês já fechado que mudou numa atualização: fica em destaque até a atualização seguinte e depois vira histórico
CREATE TABLE finance_mc_changes (
  id            INTEGER PRIMARY KEY,
  fetch_id      INTEGER NOT NULL,
  obligation_id INTEGER NOT NULL REFERENCES finance_obligations(id) ON DELETE CASCADE,
  ref_month     TEXT NOT NULL,
  old_amount    REAL NOT NULL DEFAULT 0,
  new_amount    REAL NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (fetch_id, obligation_id, ref_month)
);
CREATE INDEX idx_finance_mc_changes_month ON finance_mc_changes(ref_month);
