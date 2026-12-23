// Cadastro único de fornecedores: incluir ou editar (usado nas Cotações e na seção Fornecedores)
import { html, api } from '../core.js';
import { sheet } from '../ui.js';

export function supplierSheet(s = null, prefill = {}) {
  const v = s || prefill;
  return sheet({
    title: s ? `Editar fornecedor · ${s.name}` : 'Novo fornecedor',
    body: html`<div class="field"><label class="req" for="qs-n">Nome</label><input type="text" id="qs-n" name="name" class="in-upper" autocapitalize="characters" required maxlength="160" value="${v.name || ''}"></div>
      <div class="form-row"><div class="field"><label for="qs-c">CNPJ</label><input type="text" id="qs-c" name="cnpj" maxlength="30" value="${v.cnpj || ''}"></div><div class="field"><label for="qs-p">Telefone</label><input type="text" id="qs-p" name="phone" maxlength="80" value="${v.phone || ''}"></div></div>
      <div class="form-row"><div class="field"><label for="qs-e">E-mail</label><input type="email" id="qs-e" name="email" maxlength="160" value="${v.email || ''}"></div><div class="field"><label for="qs-ct">Contato</label><input type="text" id="qs-ct" name="contact" maxlength="120" value="${v.contact || ''}"></div></div>
      <div class="field"><label for="qs-a">Endereço</label><input type="text" id="qs-a" name="address" maxlength="300" value="${v.address || ''}"></div>
      <div class="field"><label for="qs-d">Disciplinas que atende</label><input type="text" id="qs-d" name="disciplines" maxlength="400" value="${Array.isArray(v.disciplines) ? v.disciplines.join(', ') : v.disciplines || ''}" placeholder="Separe por vírgula. Ex.: HVAC, Elétrica"></div>
      <div class="field"><label for="qs-o">Observações</label><textarea id="qs-o" name="notes" rows="2" maxlength="1000">${v.notes || ''}</textarea></div>
      ${s ? html`<label class="switch"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}>Ativo (aparece para novas solicitações)</label>
      <p class="hint">A alteração vale para todos os projetos: as cotações já feitas passam a mostrar os dados novos.</p>` : ''}`,
    submitLabel: s ? 'Salvar' : 'Cadastrar',
    onSubmit: x => {
      const body = { ...x, ...(s ? { active: x.active === 'on' } : {}) };
      return api(s ? `/suppliers/${s.id}` : '/suppliers', { method: s ? 'PUT' : 'POST', body });
    },
  });
}
