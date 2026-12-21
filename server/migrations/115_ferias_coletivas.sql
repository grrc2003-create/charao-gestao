-- Férias coletivas: um lançamento para várias pessoas no mesmo período. Cada pessoa recebe as férias dela (ligadas aqui);
-- os dias que passam do saldo viram licença remunerada. Os dias podem ser marcados como não trabalhados nas obras escolhidas.
CREATE TABLE collective_vacations (
  id           INTEGER PRIMARY KEY,
  start_date   TEXT NOT NULL,
  end_date     TEXT NOT NULL,
  days         INTEGER NOT NULL,
  note         TEXT,
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  cancelled_at TEXT,
  cancelled_by INTEGER REFERENCES users(id)
);
ALTER TABLE vacations ADD COLUMN collective_id INTEGER REFERENCES collective_vacations(id);
ALTER TABLE vacations ADD COLUMN paid_leave_days INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_vacations_collective ON vacations(collective_id);

INSERT OR IGNORE INTO reschedule_reasons (name, sort_order)
  SELECT 'Férias coletivas', COALESCE(MAX(sort_order), 0) + 1 FROM reschedule_reasons
  WHERE NOT EXISTS (SELECT 1 FROM reschedule_reasons WHERE name = 'Férias coletivas' COLLATE NOCASE);
