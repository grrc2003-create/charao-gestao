-- Folha de Campo: linhas da folha (pessoa ou empreitada) que não entram na conta do contrato de mão de obra.
-- Migração apenas aditiva: tudo continua entrando (0) até ser sinalizado.
ALTER TABLE field_sheet_people ADD COLUMN off_contract INTEGER NOT NULL DEFAULT 0;
ALTER TABLE field_sheet_contracts ADD COLUMN off_contract INTEGER NOT NULL DEFAULT 0;
