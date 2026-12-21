-- Almoxarifado e Ferramentaria (Gestão de Obras): estoque de materiais da SEDE e de cada obra, remessas,
-- consumo, devolução de sobra e ferramentas (empréstimo, devolução e manutenção).
-- Local: 0 = SEDE; > 0 = id da obra (projects). Saldos sempre calculados do razão (stock_ledger).
CREATE TABLE stock_materials (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, unit TEXT NOT NULL,
  unit_value REAL, -- valor unitário de referência (R$); atualizado pelo valor informado na última entrada
  active INTEGER NOT NULL DEFAULT 1, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));

-- Operação (cabeçalho): entrada, remessa (SEDE → obra), recebimento, consumo, sobra, estorno
CREATE TABLE stock_ops (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('entrada','remessa','recebimento','consumo','sobra','estorno')),
  from_loc INTEGER, to_loc INTEGER,
  consumer_project_id INTEGER REFERENCES projects(id),   -- obra que usou (consumo / sobra)
  shipment_id INTEGER REFERENCES stock_ops(id),          -- recebimento → remessa
  parent_id INTEGER REFERENCES stock_ops(id),            -- sobra → consumo; estorno → operação estornada
  person_user_id INTEGER REFERENCES users(id), person_worker_id INTEGER REFERENCES field_workers(id), person_name TEXT,
  note TEXT, request_key TEXT UNIQUE,
  reversed_by INTEGER REFERENCES stock_ops(id),
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_stock_ops_kind ON stock_ops(kind);
CREATE INDEX idx_stock_ops_ship ON stock_ops(shipment_id);
CREATE TABLE stock_op_lines (id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES stock_ops(id), material_id INTEGER NOT NULL REFERENCES stock_materials(id), qty REAL NOT NULL, unit_value REAL);
CREATE INDEX idx_stock_lines_op ON stock_op_lines(op_id);

-- Razão: disp (disponível no local), transito (remessa a caminho do local), consumo (consumido pela obra)
CREATE TABLE stock_ledger (
  id INTEGER PRIMARY KEY, op_id INTEGER NOT NULL REFERENCES stock_ops(id), material_id INTEGER NOT NULL REFERENCES stock_materials(id),
  loc INTEGER NOT NULL, bucket TEXT NOT NULL CHECK (bucket IN ('disp','transito','consumo')), shipment_id INTEGER, qty REAL NOT NULL);
CREATE INDEX idx_stock_ledger ON stock_ledger(material_id, loc, bucket);
CREATE INDEX idx_stock_ledger_ship ON stock_ledger(shipment_id);

-- Ferramentas: individual (patrimônio próprio) ou por quantidade (retornáveis, ex.: escoras).
-- Dona: SEDE (0) ou a obra que comprou (> 0); a da obra, no fim, é transferida para a SEDE.
CREATE TABLE tools (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'unidade' CHECK (kind IN ('unidade','quantidade')),
  name TEXT NOT NULL, patrimonio TEXT NOT NULL UNIQUE COLLATE NOCASE, image_file TEXT,
  owner_loc INTEGER NOT NULL DEFAULT 0,
  unit_value REAL, -- valor de compra por unidade (R$)
  total_qty INTEGER NOT NULL DEFAULT 1, maint_qty INTEGER NOT NULL DEFAULT 0,
  arrived_at TEXT,                                        -- NULL: pré-cadastrada, aguardando chegada
  active INTEGER NOT NULL DEFAULT 1, note TEXT,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE tool_loans (
  id INTEGER PRIMARY KEY, tool_id INTEGER NOT NULL REFERENCES tools(id), project_id INTEGER NOT NULL REFERENCES projects(id),
  person_user_id INTEGER REFERENCES users(id), person_worker_id INTEGER REFERENCES field_workers(id), person_name TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1, returned_qty INTEGER NOT NULL DEFAULT 0, due_date TEXT,
  request_key TEXT UNIQUE, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT);
CREATE INDEX idx_tool_loans_tool ON tool_loans(tool_id, closed_at);
CREATE INDEX idx_tool_loans_project ON tool_loans(project_id, closed_at);
-- Histórico da ferramenta (cadastro, chegada, empréstimo, devolução, manutenção)
CREATE TABLE tool_events (
  id INTEGER PRIMARY KEY, tool_id INTEGER NOT NULL REFERENCES tools(id), loan_id INTEGER REFERENCES tool_loans(id),
  kind TEXT NOT NULL CHECK (kind IN ('cadastro','chegada','emprestimo','devolucao','avaria','liberacao','foto','edicao','transferencia')),
  qty INTEGER, project_id INTEGER REFERENCES projects(id), person_name TEXT, note TEXT, request_key TEXT UNIQUE,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_tool_events_tool ON tool_events(tool_id);
