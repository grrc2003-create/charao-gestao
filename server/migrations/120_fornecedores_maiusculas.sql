-- Nome dos fornecedores sempre em maiúsculas: acerta os já cadastrados (os novos são gravados assim pelo servidor).
-- upper_name é registrada em server/db.js e trata os acentos.
UPDATE suppliers SET name = upper_name(name) WHERE name <> upper_name(name);
