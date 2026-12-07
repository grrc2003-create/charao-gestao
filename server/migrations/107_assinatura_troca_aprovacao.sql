-- Assinatura salva travada: depois de salva, a troca (ou remoção) feita por quem não é administrador vira um pedido
-- que o administrador aprova ou recusa. Migração apenas aditiva.
CREATE TABLE signature_change_requests (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL DEFAULT 'troca' CHECK (kind IN ('troca', 'remocao')),
  image_file    TEXT,                                   -- nova assinatura (troca)
  source        TEXT,                                   -- desenho | arquivo
  reason        TEXT,                                   -- motivo informado pela pessoa
  status        TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovada', 'recusada', 'cancelada')),
  requested_at  TEXT NOT NULL DEFAULT (datetime('now')),
  decided_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at    TEXT,
  decision_note TEXT
);
CREATE INDEX idx_signature_change_requests_user ON signature_change_requests(user_id, status);
