-- Folha (Administrativa): pessoas que emitem nota fiscal. Ao fechar a folha, quem está marcado recebe no Meu painel
-- o alerta para emitir a nota do valor do mês e informa o número, a data e o arquivo. Migração apenas aditiva.
ALTER TABLE payroll_people ADD COLUMN needs_invoice INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payroll_entries ADD COLUMN invoice_required INTEGER NOT NULL DEFAULT 0;   -- copiado da pessoa no fechamento

CREATE TABLE payroll_invoices (
  id            INTEGER PRIMARY KEY,
  entry_id      INTEGER NOT NULL UNIQUE REFERENCES payroll_entries(id) ON DELETE CASCADE,
  number        TEXT NOT NULL,
  issue_date    TEXT NOT NULL,
  stored_name   TEXT,
  mime          TEXT,
  size          INTEGER,
  original_name TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
