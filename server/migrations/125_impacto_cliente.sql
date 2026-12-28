-- Impacto do que foi causado pelo cliente: dias de atraso e o que foi afetado (opcionais). Migração aditiva.
ALTER TABLE project_records ADD COLUMN client_days INTEGER;
ALTER TABLE project_records ADD COLUMN client_effect TEXT;
