-- Lista Mestra: retroceder uma etapa já concluída, com motivo, explicação e (se a pessoa escolher) um registro no projeto.
-- back = 1: linhas do histórico que fazem parte de um retrocesso (a principal, com cascade = 0, é a da etapa para a qual voltou).
ALTER TABLE ml_changes ADD COLUMN back INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ml_changes ADD COLUMN record_id INTEGER REFERENCES project_records(id) ON DELETE SET NULL;
