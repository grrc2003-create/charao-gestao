-- Fornecedores vira uma seção liberável no Cadastro da Equipe → Seções liberadas.
-- Quem já tem a lista de seções salva continua com o acesso que tinha: entra "fornecedores"
-- para os usuários internos que têm Projetos (o acesso dependia dos projetos com cotação) e para os administradores.
UPDATE users SET sections = json_insert(sections, '$[#]', 'fornecedores')
WHERE sections IS NOT NULL AND json_valid(sections) AND json_type(sections) = 'array'
  AND is_external = 0
  AND (role = 'admin' OR EXISTS (SELECT 1 FROM json_each(users.sections) WHERE value = 'projetos'))
  AND NOT EXISTS (SELECT 1 FROM json_each(users.sections) WHERE value = 'fornecedores');
