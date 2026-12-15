-- BM com folha no mesmo período: como o valor da medição foi pago ao fornecedor.
--  saldo    = só o que faltava (BM − folhas cobertas)
--  integral = o valor cheio do BM, em duplicidade com as folhas
--  NULL     = ainda não informado (a conta continua como antes e a tela pede a informação)
ALTER TABLE field_measurements ADD COLUMN paid_mode TEXT CHECK (paid_mode IN ('saldo', 'integral'));
