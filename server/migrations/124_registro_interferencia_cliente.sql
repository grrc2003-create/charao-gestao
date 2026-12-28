-- Registro marcado como interferência do cliente no andamento do projeto: ganha destaque na História do projeto.
-- Marca feita por pessoa (nenhum registro existente é marcado sozinho). Migração aditiva.
ALTER TABLE project_records ADD COLUMN client_impact INTEGER NOT NULL DEFAULT 0;
