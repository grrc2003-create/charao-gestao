-- Troca de frequência e reabertura de tarefas recorrentes: quantas ocorrências foram criadas antes da regra atual.
-- As datas da regra (a partir de start_date) contam depois dessas; as séries existentes continuam iguais (0).
ALTER TABLE recurrences ADD COLUMN seq_base INTEGER NOT NULL DEFAULT 0;
