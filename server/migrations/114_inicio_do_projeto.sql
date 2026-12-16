-- Mudança do início do projeto: dia e hora em que as datas da atividade foram movidas junto.
-- A partir daí o prazo original passa a ser o novo (os reagendamentos anteriores continuam registrados no histórico).
ALTER TABLE tasks ADD COLUMN replanned_at TEXT;
