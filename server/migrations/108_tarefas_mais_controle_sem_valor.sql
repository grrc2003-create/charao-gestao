-- Tarefas do Financeiro "Atualizar no Mais Controle: recebimento…": sem valores no título e na descrição
-- (o valor fica na medição, aberta pelo link da tarefa). Só altera as tarefas já criadas nesse formato.
UPDATE tasks SET title = substr(title, 1, instr(title, ' · R$') - 1)
 WHERE title LIKE 'Atualizar no Mais Controle: recebimento %' AND instr(title, ' · R$') > 0;

UPDATE tasks SET description = x.newdesc FROM (
  SELECT id, substr(description, 1, p) || 'Recebido em ' || substr(rest, 13, 10)
         || CASE WHEN instr(line, 'pagamento parcial') > 0 THEN ' · pagamento parcial (saldo em aberto na medição)' ELSE '' END
         || CASE WHEN e > 0 THEN substr(rest, e) ELSE '' END AS newdesc
  FROM (
    SELECT id, description, p, rest, e, CASE WHEN e > 0 THEN substr(rest, 1, e - 1) ELSE rest END AS line
    FROM (
      SELECT id, description, p, substr(description, p + 1) AS rest, instr(substr(description, p + 1), char(10)) AS e
      FROM (
        SELECT id, description, instr(description, char(10) || 'Recebido em ') AS p
        FROM tasks WHERE title LIKE 'Atualizar no Mais Controle: recebimento %'
      ) WHERE p > 0
    )
  ) WHERE instr(line, 'R$') > 0
) AS x WHERE tasks.id = x.id;
