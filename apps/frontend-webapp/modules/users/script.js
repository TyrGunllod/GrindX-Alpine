class UsersController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        // Estado reativo (Alpine)
        this.users = [];
        this.usersLoading = false;
        this.usersError = '';
        this.currentUser = null;
        this.userForm = this._defaultUserForm();
        this.userPassword = '';
        this.userModalOpen = false;
        this.permissoesOpen = false;
        this.modalTitle = 'Cadastrar Usuário';
        this.userPasswordRequired = false;
        this.passwordHintVisible = true;
        this.autoGenUsername = true;
        this.piiEnabled = true;
        this.saving = false;
    }

    _defaultUserForm() {
        return {
            username: '', role: 'leitura', nome_completo: '', email: '',
            codigo: '', cbo: '', salario: '', departamento: '', cargo: '', classificacao: '',
            cpf: '', rg: '', endereco: '', numero: '', cep: '', bairro: '', cidade: '', uf: '',
            telefone: '', celular: '',
        };
    }

    async init() {
        console.log('Módulo de Usuários Inicializado');

        if (!this.requireAuth('../../index.html')) {
            console.error('Token não encontrado no LocalStorage!');
            this.usersError = 'Sessão expirada. Faça login novamente.';
            return;
        }

        this.setBadgeVersao();
        this.setupEnterNavigation();
        await this.loadUsers();
    }

    // Getters — lógica de template fica no controller (build CSP)
    get roleOptions() {
        return window.grindx.constants.USER_ROLES.filter(r => r.value !== 'admin');
    }

    get usersReady() {
        return !this.usersLoading && !this.usersError;
    }

    get usersEmpty() {
        return this.usersReady && this.users.length === 0;
    }

    avatarUrl(user) {
        return 'https://ui-avatars.com/api/?name=' + encodeURIComponent(user.nome_completo || '')
            + '&background=4f46e5&color=fff&bold=true';
    }

    /** Navegação por Enter dentro do form (comportamento legado, nós estáticos). */
    setupEnterNavigation() {
        const focusable = document.querySelectorAll('#userForm input, #userForm select, #userForm button, .modal-dialog input');
        focusable.forEach(el => {
            el.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (el.id === 'userCbo') this.lookupCbo();
                if (el.id === 'userCep') this.lookupCep();
                let next = false;
                for (const f of focusable) {
                    if (f.disabled) continue;
                    if (next) { f.focus(); break; }
                    if (f === el) next = true;
                }
            });
        });
    }

    // --- Auto-gen de username ---

    gerarUsername(nomeCompleto) {
        if (!nomeCompleto || !nomeCompleto.trim()) return '';
        const conectivos = new Set(['do', 'da', 'de', 'dos', 'das', 'e']);
        const partes = nomeCompleto.trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (partes.length === 0) return '';

        const primeiroNome = partes[0];
        const iniciais = partes.slice(1)
            .filter(p => !conectivos.has(p))
            .map(p => p[0] || '')
            .join('');

        return primeiroNome + iniciais;
    }

    syncUsername() {
        if (this.autoGenUsername) {
            this.userForm.username = this.gerarUsername(this.userForm.nome_completo);
        }
    }

    onUsernameFocus() {
        this.autoGenUsername = false;
    }

    onUsernameBlur() {
        if (!this.userForm.username) this.autoGenUsername = true;
    }

    // --- Máscaras de campo (via estado — x-model mantém tudo sincronizado) ---

    maskFocus(field) {
        if (field === 'salario') {
            this.userForm.salario = this.unformatSalario(this.userForm.salario);
            return;
        }
        this.userForm[field] = this.stripMask(this.userForm[field]);
    }

    maskBlur(field) {
        const formatters = {
            cpf: v => this.formatCpf(v),
            rg: v => this.formatRg(v),
            cep: v => this.formatCep(v),
            telefone: v => this.formatFone(v, false),
            celular: v => this.formatFone(v, true),
            salario: v => this.formatSalario(v),
        };
        const fmt = formatters[field];
        if (fmt && this.userForm[field]) this.userForm[field] = fmt(this.userForm[field]);
        if (field === 'cep') this.lookupCep();
    }

    async lookupCbo() {
        const cbo = this.userForm.cbo.replace(/\D/g, '').slice(0, 6);
        if (cbo.length < 4) return;
        try {
            const xml = await window.grindx.api.get('/cbo/' + cbo);
            const parser = new DOMParser();
            const doc = parser.parseFromString(xml, 'text/xml');
            const desc = doc.querySelector('descricao');
            if (desc && desc.textContent) {
                this.userForm.cargo = desc.textContent;
            } else {
                this.showToast('CBO não encontrado.', 'error');
            }
        } catch (e) {
            this.showToast('Erro ao consultar CBO.', 'error');
        }
    }

    async lookupCep() {
        const cep = this.userForm.cep.replace(/\D/g, '').slice(0, 8);
        if (cep.length < 8) return;
        try {
            const data = await window.grindx.api.get('/cep/' + cep);
            if (data.logradouro) this.userForm.endereco = data.logradouro;
            if (data.bairro) this.userForm.bairro = data.bairro;
            if (data.localidade) this.userForm.cidade = data.localidade;
            if (data.uf) this.userForm.uf = data.uf;
            if (!data.logradouro) this.showToast('CEP não encontrado.', 'error');
        } catch (e) {
            this.showToast('Erro ao consultar CEP.', 'error');
        }
    }

    formatCpf(v) {
        const d = v.replace(/\D/g, '').slice(0, 11);
        if (d.length <= 3) return d;
        if (d.length <= 6) return d.slice(0, 3) + '.' + d.slice(3);
        if (d.length <= 9) return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6);
        return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-' + d.slice(9, 11);
    }

    formatCep(v) {
        const d = v.replace(/\D/g, '').slice(0, 8);
        if (d.length <= 5) return d;
        return d.slice(0, 5) + '-' + d.slice(5);
    }

    formatFone(v, isCelular) {
        const d = v.replace(/\D/g, '').slice(0, isCelular ? 11 : 10);
        if (d.length < 3) return d;
        let s = '(' + d.slice(0, 2) + ') ';
        if (isCelular) {
            s += d.slice(2, 7);
            if (d.length > 7) s += '-' + d.slice(7);
        } else {
            s += d.slice(2, 6);
            if (d.length > 6) s += '-' + d.slice(6);
        }
        return s;
    }

    formatRg(v) {
        const d = v.replace(/\D/g, '').slice(0, 9);
        if (d.length <= 2) return d;
        if (d.length <= 5) return d.slice(0, 2) + '.' + d.slice(2);
        if (d.length <= 8) return d.slice(0, 2) + '.' + d.slice(2, 5) + '.' + d.slice(5);
        return d.slice(0, 2) + '.' + d.slice(2, 5) + '.' + d.slice(5, 8) + '-' + d.slice(8);
    }

    formatSalario(v) {
        if (!v) return '';
        const parts = v.replace(',', '.').split('.');
        const num = parseInt(parts[0], 10) || 0;
        const dec = parts.length > 1 ? parts[1].slice(0, 2).padEnd(2, '0') : '00';
        return num.toLocaleString('pt-BR') + ',' + dec;
    }

    unformatSalario(v) {
        return v.replace(/\./g, '').replace(',', '.');
    }

    stripMask(v) {
        return v.replace(/\D/g, '');
    }

    showToast(message, type) {
        const region = document.getElementById('toastRegion') || (() => {
            const r = document.createElement('div');
            r.id = 'toastRegion';
            r.className = 'toast-region';
            document.body.appendChild(r);
            return r;
        })();
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        region.appendChild(toast);
        setTimeout(() => toast.remove(), 4000);
    }

    async loadUsers() {
        this.usersLoading = true;
        this.usersError = '';
        try {
            const result = await window.grindx.api.get('/usuarios', { exclude_role: 'admin' });
            if (result && Array.isArray(result.items)) {
                this.users = result.items;
            } else {
                this.users = [];
            }
        } catch (err) {
            this.users = [];
            this.usersError = window.grindx.components.LoadingSpinner.toUserMessage(err);
        } finally {
            this.usersLoading = false;
        }
    }

    openCreateModal() {
        this.resetForm();
        this.modalTitle = 'Cadastrar Usuário';
        this.passwordHintVisible = true;
        this.userPasswordRequired = true;
        this.userModalOpen = true;
    }

    async editUser(id) {
        const user = this.users.find(u => u.id == id);
        if (!user) return;

        this.currentUser = id;
        this.autoGenUsername = false;
        this.modalTitle = 'Editar Usuário';
        this.passwordHintVisible = true;
        this.userPasswordRequired = false;

        // PII vem do endpoint admin-only; sem acesso, campos ficam travados
        let detalhes = user;
        let podeVerPii = true;
        try {
            detalhes = await window.grindx.api.get(`/usuarios/${id}/completo`);
        } catch (err) {
            detalhes = user;
            podeVerPii = false;
        }

        this.userForm = {
            ...this._defaultUserForm(),
            username: user.username || '',
            role: user.role || 'leitura',
            nome_completo: user.nome_completo || '',
            email: user.email || '',
            codigo: user.codigo || '',
            cbo: user.cbo || '',
            salario: detalhes.salario ? this.formatSalario(detalhes.salario) : '',
            departamento: user.departamento || '',
            cargo: user.cargo || '',
            classificacao: user.classificacao || '',
            cpf: detalhes.cpf ? this.formatCpf(detalhes.cpf) : '',
            rg: detalhes.rg ? this.formatRg(detalhes.rg) : '',
            endereco: detalhes.endereco || '',
            numero: detalhes.numero || '',
            cep: detalhes.cep ? this.formatCep(detalhes.cep) : '',
            bairro: detalhes.bairro || '',
            cidade: detalhes.cidade || '',
            uf: detalhes.uf || '',
            telefone: detalhes.telefone ? this.formatFone(detalhes.telefone, false) : '',
            celular: detalhes.celular ? this.formatFone(detalhes.celular, true) : '',
        };
        this.userPassword = '';
        this.piiEnabled = podeVerPii;

        this.userModalOpen = true;
    }

    async saveUser() {
        if (!this.validateUserForm()) return;

        const f = this.userForm;
        const formData = {
            nome_completo: f.nome_completo.trim(),
            email: f.email.trim(),
            username: f.username.trim(),
            role: f.role,
            codigo: f.codigo,
            cbo: f.cbo,
            departamento: f.departamento,
            cargo: f.cargo,
            classificacao: f.classificacao,
            endereco: f.endereco,
            numero: f.numero,
            bairro: f.bairro,
            cidade: f.cidade,
            uf: f.uf,
        };

        const cpf = this.stripMask(f.cpf);
        const cep = this.stripMask(f.cep);
        const telefone = this.stripMask(f.telefone);
        const celular = this.stripMask(f.celular);
        const rg = this.stripMask(f.rg);
        const salario = f.salario;

        if (cpf) formData.cpf = cpf;
        if (cep) formData.cep = cep;
        if (telefone) formData.telefone = telefone;
        if (celular) formData.celular = celular;
        if (rg) formData.rg = rg;
        if (salario) formData.salario = this.unformatSalario(salario);

        if (this.userPassword) formData.password = this.userPassword;

        this.saving = true;
        try {
            if (this.currentUser) {
                const updatedUser = await window.grindx.api.put(`/usuarios/${this.currentUser}`, formData);
                this.upsertUser(updatedUser);
            } else {
                formData.ativo = true;
                const createdUser = await window.grindx.api.post('/usuarios', formData);
                this.upsertUser(createdUser);
            }

            this.showToast('Usuário salvo com sucesso.', 'success');
            this.closeUserModal();
        } catch (err) {
            this.handleSaveError(err);
        } finally {
            this.saving = false;
        }
    }

    handleSaveError(err) {
        const msg = err.message || err.detail || 'Erro ao salvar usuário.';
        this.showToast(msg, 'error');
    }

    validateUserForm() {
        const username = this.userForm.username.trim();
        if (!username || username.length < 3) {
            this.showToast('Nome de usuário deve ter no mínimo 3 caracteres.', 'warning');
            return false;
        }
        const nome = this.userForm.nome_completo.trim();
        if (!nome || nome.length < 2) {
            this.showToast('Nome completo é obrigatório.', 'warning');
            return false;
        }
        const email = this.userForm.email.trim();
        if (!email || !email.includes('@')) {
            this.showToast('E-mail inválido.', 'warning');
            return false;
        }
        if (!this.currentUser && (!this.userPassword || this.userPassword.length < 6)) {
            this.showToast('Senha deve ter no mínimo 6 caracteres.', 'warning');
            return false;
        }
        return true;
    }

    async toggleUserStatus(id) {
        const user = this.users.find(u => u.id == id);
        const novoStatus = !user?.ativo;
        try {
            const updatedUser = await window.grindx.api.put(`/usuarios/${id}`, { ativo: novoStatus });
            this.upsertUser(updatedUser);
            this.showToast(`Usuário ${novoStatus ? 'ativado' : 'desativado'} com sucesso.`, 'success');
        } catch (err) {
            this.showToast(err.message || 'Erro ao alterar status.', 'error');
        }
    }

    async toggleUserAprovador(id) {
        const user = this.users.find(u => u.id == id);
        const novoValor = !user?.aprovador;
        try {
            const updatedUser = await window.grindx.api.put(`/usuarios/${id}`, { aprovador: novoValor });
            this.upsertUser(updatedUser);
            this.showToast(`Aprovador ${novoValor ? 'ativado' : 'desativado'} com sucesso.`, 'success');
        } catch (err) {
            this.showToast(err.message || 'Erro ao alterar aprovador.', 'error');
        }
    }

    upsertUser(user) {
        if (!user?.id) return;
        const index = this.users.findIndex(item => String(item.id) === String(user.id));
        if (index >= 0) {
            this.users[index] = user;
        } else {
            this.users = [user, ...this.users];
        }
    }

    resetForm() {
        this.currentUser = null;
        this.autoGenUsername = true;
        this.userForm = this._defaultUserForm();
        this.userPassword = '';
        this.passwordHintVisible = false;
        this.userPasswordRequired = false;
        const errorEls = document.querySelectorAll('.field-error');
        errorEls.forEach(el => el.style.display = 'none');
    }

    closeUserModal() {
        this.userModalOpen = false;
        this.resetForm();
    }

    closePermissoes() {
        this.permissoesOpen = false;
    }

    // --- Permissões: árvore imperativa (recursão; strings sem atributos x-*) ---

    async openPermissoes(id) {
        this.currentUser = id;
        const container = document.getElementById('permissoesContent');
        container.innerHTML = '<p>Carregando permissões...</p>';
        this.permissoesOpen = true;

        try {
            const [userModulos, menu] = await Promise.all([
                window.grindx.api.get(`/usuarios/${id}/modulos`),
                window.grindx.api.get('/portal/menu')
            ]);

            const liberados = new Set(userModulos.modulos || []);

            const renderModulo = (mod, depth = 0) => {
                const checked = liberados.has(mod.id) ? 'checked' : '';
                const isAdminOnly = mod.role_minima === 'admin';
                const badge = isAdminOnly ? ' <span class="badge badge-admin-only">Admin</span>' : '';
                return `
                    <label class="perm-checkbox ${depth > 0 ? 'perm-checkbox-child' : ''}">
                        <input type="checkbox" name="modulo" value="${mod.id}" ${checked}>
                        <i class="${mod.icone || 'fas fa-cube'}"></i>
                        <span>${mod.nome}</span>
                        ${badge}
                    </label>
                `;
            };

            const renderChildren = (children) => {
                return children.map(child => {
                    const childMods = (child.modulos || []).map(m => renderModulo(m, 1)).join('');
                    const sub = renderChildren(child.children || []);
                    if (!childMods && !sub) return '';
                    return `
                        <div class="perm-subgroup">
                            <div class="perm-subgroup-header">
                                <i class="${child.icone || 'fas fa-folder'}"></i>
                                <span>${child.nome}</span>
                            </div>
                            <div class="perm-modules">${childMods}${sub}</div>
                        </div>
                    `;
                }).join('');
            };

            let html = '<div class="perm-container">';
            menu.forEach(aba => {
                const directMods = (aba.modulos || []).map(m => renderModulo(m)).join('');
                const childrenHtml = renderChildren(aba.children || []);
                const totalMods = (aba.modulos || []).length
                    + (aba.children || []).reduce((acc, c) => acc + (c.modulos || []).length, 0);
                const checkedCount = (aba.modulos || []).filter(m => liberados.has(m.id)).length;
                const allChecked = totalMods > 0 && checkedCount === totalMods;

                html += `
                    <div class="perm-aba">
                        <div class="perm-aba-header">
                            <div class="perm-aba-title">
                                <i class="${aba.icone || 'fas fa-folder'}"></i>
                                <span>${aba.nome}</span>
                            </div>
                            <label class="perm-toggle-label" title="${allChecked ? 'Limpar todos' : 'Selecionar todos'}">
                                <input type="checkbox" class="perm-aba-toggle" ${allChecked ? 'checked' : ''}>
                                <span class="perm-toggle-text">${allChecked ? 'Limpar' : 'Selecionar todos'}</span>
                            </label>
                        </div>
                        <div class="perm-modules">
                            ${directMods}
                            ${childrenHtml}
                        </div>
                    </div>
                `;
            });
            html += '</div>';
            container.innerHTML = html;

            container.querySelectorAll('.perm-aba-toggle').forEach(cb => {
                cb.addEventListener('change', function () {
                    const abaCard = this.closest('.perm-aba');
                    abaCard.querySelectorAll('input[name="modulo"]').forEach(m => m.checked = this.checked);
                    const txt = this.closest('.perm-toggle-label').querySelector('.perm-toggle-text');
                    txt.textContent = this.checked ? 'Limpar' : 'Selecionar todos';
                });
            });
        } catch (err) {
            container.innerHTML = '<p class="text-danger">Erro ao carregar permissões.</p>';
        }
    }

    async savePermissoes() {
        const checkboxes = document.querySelectorAll('#permissoesContent input[name="modulo"]:checked');
        const moduloIds = Array.from(checkboxes).map(cb => parseInt(cb.value));

        try {
            await window.grindx.api.put(`/usuarios/${this.currentUser}/modulos`, { modulo_ids: moduloIds });
            this.showToast('Permissões atualizadas com sucesso.', 'success');
            this.closePermissoes();
        } catch (err) {
            this.showToast(err.message || 'Erro ao salvar permissões.', 'error');
        }
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xUsers', () => new UsersController());
});
