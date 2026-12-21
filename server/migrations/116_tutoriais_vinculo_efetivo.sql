-- Tutoriais do sistema (Férias e Cadastro da Equipe): o vínculo passa a se chamar "Efetivo" nos textos.
-- Só troca a palavra nos tutoriais do sistema (SIS-*); textos escritos pela empresa não são tocados.
UPDATE processes SET published = replace(replace(published, '(CLT, PJ ou Estagiário)', '(Efetivo, PJ ou Estagiário)'), '"rules":"CLT: até 3 partes', '"rules":"Efetivo: até 3 partes')
  WHERE code LIKE 'SIS-%' AND published LIKE '%CLT%';
UPDATE processes SET draft = replace(replace(draft, '(CLT, PJ ou Estagiário)', '(Efetivo, PJ ou Estagiário)'), '"rules":"CLT: até 3 partes', '"rules":"Efetivo: até 3 partes')
  WHERE code LIKE 'SIS-%' AND draft LIKE '%CLT%';
UPDATE process_versions SET content = replace(replace(content, '(CLT, PJ ou Estagiário)', '(Efetivo, PJ ou Estagiário)'), '"rules":"CLT: até 3 partes', '"rules":"Efetivo: até 3 partes')
  WHERE content LIKE '%CLT%' AND process_id IN (SELECT id FROM processes WHERE code LIKE 'SIS-%')
    AND version = (SELECT version FROM processes p WHERE p.id = process_versions.process_id);
