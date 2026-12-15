-- Ferramentas de Gestão (Gestão da Empresa): ferramentas de IA, skills e orientações de uso das IAs da empresa.
-- Leitura: quem tem a seção "ferramentas". Edição: administrador, gestor e coordenador com a seção.
-- Os tipos são um cadastro da empresa (incluir, renomear e excluir na própria tela).
CREATE TABLE ai_tool_types (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL
);
INSERT INTO ai_tool_types (id, name) VALUES (1, 'Ferramentas de IA'), (2, 'Skills'), (3, 'Orientações');

CREATE TABLE ai_tools (
  id          INTEGER PRIMARY KEY,
  type_id     INTEGER NOT NULL REFERENCES ai_tool_types(id),
  title       TEXT NOT NULL,
  area        TEXT,                                   -- para que área serve (Orçamentos, Obras, Financeiro...)
  ai          TEXT,                                   -- em qual IA usar (Claude, ChatGPT...)
  summary     TEXT,                                   -- para que serve
  url         TEXT,                                   -- endereço da ferramenta ou do material
  content     TEXT,                                   -- como usar / orientação
  copy_text   TEXT,                                   -- texto pronto para copiar e colar na IA
  archived    INTEGER NOT NULL DEFAULT 0,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE ai_tool_files (
  id            INTEGER PRIMARY KEY,
  tool_id       INTEGER NOT NULL REFERENCES ai_tools(id) ON DELETE CASCADE,
  stored_name   TEXT NOT NULL UNIQUE,
  mime          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  original_name TEXT,
  uploaded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX idx_ai_tool_files ON ai_tool_files(tool_id);

-- Usuários internos com lista de seções salva recebem a seção nova (terceirizados: liberar no Cadastro da Equipe)
UPDATE users SET sections = json_insert(sections, '$[#]', 'ferramentas')
WHERE sections IS NOT NULL AND json_valid(sections) AND json_type(sections) = 'array'
  AND is_external = 0
  AND NOT EXISTS (SELECT 1 FROM json_each(users.sections) WHERE value = 'ferramentas');
