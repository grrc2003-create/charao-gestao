-- Reagendamento causado pelo cliente: não pesa nos indicadores da pessoa e é medido no indicador "Desvio pelo cliente".
-- by_client na justificativa: marcada em Configurações. No reagendamento: guardado no momento do registro, para que
-- mudar a marca depois não altere o histórico. Migração aditiva: nenhum prazo ou registro é apagado.
ALTER TABLE reschedule_reasons ADD COLUMN by_client INTEGER NOT NULL DEFAULT 0;
ALTER TABLE task_reschedules ADD COLUMN by_client INTEGER NOT NULL DEFAULT 0;
ALTER TABLE dependency_events ADD COLUMN by_client INTEGER NOT NULL DEFAULT 0;

-- As justificativas que já citam o cliente (ex.: "Aguardando liberação ou decisão do cliente") e o que foi registrado com elas
UPDATE reschedule_reasons SET by_client = 1 WHERE name LIKE '%cliente%';
UPDATE task_reschedules SET by_client = 1
  WHERE reason_name LIKE '%cliente%' OR reason_id IN (SELECT id FROM reschedule_reasons WHERE by_client = 1);
UPDATE dependency_events SET by_client = 1 WHERE kind = 'reagendamento' AND EXISTS (
  SELECT 1 FROM task_reschedules r WHERE r.task_id = dependency_events.cause_task_id AND r.by_client = 1
    AND r.old_due = dependency_events.cause_old_due AND r.new_due = dependency_events.cause_new_due);
