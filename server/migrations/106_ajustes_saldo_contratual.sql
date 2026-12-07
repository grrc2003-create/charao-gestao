-- @foreign_keys_off
-- Contrato de mão de obra: lançamentos que somam ou subtraem do saldo contratual.
--  · saldo: 0 = não entra no saldo contratual, 1 = soma ao saldo, -1 = subtrai do saldo
--  · novo tipo de lançamento 'ajuste' (outros acréscimos/descontos no saldo, sempre +1 ou -1)
--  · dívidas anteriores da obra também podem entrar no saldo contratual (mesma regra)
-- A tabela de lançamentos é reconstruída só para o tipo aceitar 'ajuste'; ids, dados e anexos são mantidos.
-- Tudo começa em 0: nada muda nas contas até alguém marcar.
CREATE TABLE field_labor_entries_new (
  id           INTEGER PRIMARY KEY,
  contract_id  INTEGER NOT NULL REFERENCES field_labor_contracts(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('aditivo', 'retrabalho', 'ajuste')),
  ref_date     TEXT NOT NULL,
  amount       REAL NOT NULL,
  description  TEXT NOT NULL,
  deduct       INTEGER NOT NULL DEFAULT 0,                             -- retrabalho: 1 = desconta do saldo do fornecedor
  saldo        INTEGER NOT NULL DEFAULT 0 CHECK (saldo IN (-1, 0, 1)), -- efeito no saldo contratual
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO field_labor_entries_new (id, contract_id, kind, ref_date, amount, description, deduct, saldo, created_by, created_at, updated_at)
  SELECT id, contract_id, kind, ref_date, amount, description, deduct, 0, created_by, created_at, updated_at FROM field_labor_entries;
DROP TABLE field_labor_entries;
ALTER TABLE field_labor_entries_new RENAME TO field_labor_entries;
CREATE INDEX idx_field_labor_entries ON field_labor_entries(contract_id);

ALTER TABLE field_debts ADD COLUMN saldo INTEGER NOT NULL DEFAULT 0 CHECK (saldo IN (-1, 0, 1));
