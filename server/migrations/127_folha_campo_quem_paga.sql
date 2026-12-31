-- Quem paga a folha de campo: 'empresa' (vai para o Financeiro), 'cliente' ou NULL (não informado: não vai para o Financeiro).
-- As já fechadas seguiram a regra antiga (parte da empresa no Financeiro): continuam como estão e podem ser alteradas na folha.
ALTER TABLE field_sheets ADD COLUMN payer TEXT CHECK (payer IN ('empresa', 'cliente'));
UPDATE field_sheets SET payer = 'empresa' WHERE status = 'fechada';
UPDATE field_sheets SET payer = 'cliente' WHERE status = 'fechada' AND obligation_id IS NULL
  AND (EXISTS (SELECT 1 FROM field_sheet_people e WHERE e.sheet_id = field_sheets.id AND e.client_paid > 0)
    OR EXISTS (SELECT 1 FROM field_sheet_contracts x WHERE x.sheet_id = field_sheets.id AND x.client_paid > 0));
