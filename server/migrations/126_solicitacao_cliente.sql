-- Solicitação ou alteração feita pelo cliente. NULL = o sistema reconhece pelo tipo, pela origem e por quem definiu;
-- 1 ou 0 = resposta dada por uma pessoa, que prevalece. Migração aditiva.
ALTER TABLE project_records ADD COLUMN client_request INTEGER;
