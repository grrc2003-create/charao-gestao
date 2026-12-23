-- Recesso: lançamento para várias pessoas, como as férias coletivas, mas sem mínimo de dias. Os dias descontam das férias de cada uma.
ALTER TABLE collective_vacations ADD COLUMN kind TEXT NOT NULL DEFAULT 'ferias' CHECK (kind IN ('ferias','recesso'));

INSERT OR IGNORE INTO reschedule_reasons (name, sort_order)
  SELECT 'Recesso', COALESCE(MAX(sort_order), 0) + 1 FROM reschedule_reasons
  WHERE NOT EXISTS (SELECT 1 FROM reschedule_reasons WHERE name = 'Recesso' COLLATE NOCASE);
