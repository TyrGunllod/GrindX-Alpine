/**
 * PROFILE MODULE — GrindX
 * Meus dados, troca de senha e preferências (tema/layout).
 *
 * Padrão Alpine CSP: formulário e toggles reativos; Enter-to-next imperativo
 * (nós estáticos). Este módulo roda em iframe e fala com o pai via postMessage.
 */

class ProfileController {
    constructor() {
        this.currentUser = {};

        // Estado reativo (Alpine)
        this.profileForm = this._defaultForm();
        this.selectedTheme = 'light';
        this.selectedLayout = 'topbar';
        this.selectedMobileLayout = 'sidebar';
        this.savingProfile = false;
        this.savingPassword = false;
        this.savingPreferences = false;
        this.passwordModalOpen = false;
        this.preferencesModalOpen = false;
        this.currentPassword = '';
        this.newPassword = '';
        this.confirmPassword = '';
        this.emailError = '';
        this.passwordError = '';
    }

    _defaultForm() {
        return {
            username: '', role: '', nome_completo: '', email: '',
            codigo: '', cbo: '', salario: '', departamento: '', cargo: '', classificacao: '',
            cpf: '', rg: '', endereco: '', numero: '', cep: '', bairro: '', cidade: '', uf: '',
            telefone: '', celular: '',
        };
    }

    getUserData() {
        try {
            return window.parent.grindx?.session?.getUserProfile?.() || {};
        } catch (e) {
            return {};
        }
    }

    async init() {
        this.setupEnterNavigation();
        await this.loadProfile();
    }

    _fieldFormatters() {
        return {
            cpf: v => this.formatCpf(v),
            rg: v => this.formatRg(v),
            cep: v => this.formatCep(v),
            telefone: v => this.formatTelefone(v),
            celular: v => this.formatCelular(v),
            salario: v => this.formatSalario(v),
        };
    }

    maskFocus(field) {
        if (field === 'salario') {
            this.profileForm.salario = this.unformatSalario(this.profileForm.salario);
            return;
        }
        this.profileForm[field] = this.stripMask(this.profileForm[field]);
    }

    maskBlur(field) {
        const fmt = this._fieldFormatters()[field];
        if (fmt && this.profileForm[field]) this.profileForm[field] = fmt(this.profileForm[field]);
        if (field === 'cep') this.lookupCep();
    }

    async loadProfile() {
        let profile = null;
        try {
            profile = await window.grindx.api.get('/auth/me');
        } catch (err) {
            profile = this.getUserData();
        }

        if (!profile || (!profile.username && !profile.nome_completo && !profile.id)) {
            profile = this.getUserData();
        }

        if (!profile || (!profile.username && !profile.nome_completo && !profile.id)) {
            this.showToast('Erro ao carregar perfil.', 'error');
            return;
        }

        this.currentUser = profile;

        this.profileForm = {
            ...this._defaultForm(),
            username: profile.username || '',
            role: this.formatRole(profile.role),
            nome_completo: profile.nome_completo || '',
            email: profile.email || '',
            codigo: profile.codigo || '',
            cbo: profile.cbo || '',
            departamento: profile.departamento || '',
            cargo: profile.cargo || '',
            classificacao: profile.classificacao || '',
            cpf: this.formatCpf(profile.cpf || ''),
            rg: this.formatRg(profile.rg || ''),
            salario: this.formatSalario(profile.salario || ''),
            endereco: profile.endereco || '',
            numero: profile.numero || '',
            cep: this.formatCep(profile.cep || ''),
            bairro: profile.bairro || '',
            cidade: profile.cidade || '',
            uf: profile.uf || '',
            telefone: this.formatTelefone(profile.telefone || ''),
            celular: this.formatCelular(profile.celular || ''),
        };

        // Tema/layout: reflete o estado atual (o x-if/x-show sincroniza os toggles)
        this.selectedTheme = window.grindx.theme.theme;
        this.selectedLayout = window.parent.grindx?.storage?.get('grindx_layout') || profile.layout_preference || 'topbar';
        this.selectedMobileLayout = window.parent.grindx?.storage?.get('grindx_layout_mobile') || profile.layout_mobile_preference || 'sidebar';
    }

    formatRole(role) {
        const labels = { admin: 'Administrador', operador: 'Operador', leitura: 'Leitura' };
        return labels[role] || role || 'Usuário';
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

    formatTelefone(v) { return this.formatFone(v, false); }
    formatCelular(v) { return this.formatFone(v, true); }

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

    async saveProfile() {
        this.savingProfile = true;
        this.emailError = '';

        try {
            const f = this.profileForm;
            const data = {
                codigo: f.codigo, cbo: f.cbo, departamento: f.departamento, cargo: f.cargo,
                classificacao: f.classificacao, cpf: f.cpf, rg: f.rg, salario: f.salario,
                endereco: f.endereco, numero: f.numero, bairro: f.bairro, cidade: f.cidade,
                uf: f.uf, cep: f.cep, telefone: f.telefone, celular: f.celular, email: f.email,
            };
            for (const key of ['codigo', 'cbo', 'departamento', 'cargo', 'classificacao', 'endereco', 'numero', 'bairro', 'cidade', 'uf', 'email']) {
                data[key] = String(data[key] || '').trim();
            }

            if (data.cpf) data.cpf = this.stripMask(data.cpf);
            if (data.cep) data.cep = this.stripMask(data.cep);
            if (data.telefone) data.telefone = this.stripMask(data.telefone);
            if (data.celular) data.celular = this.stripMask(data.celular);
            if (data.rg) data.rg = this.stripMask(data.rg);
            if (data.salario) data.salario = this.unformatSalario(data.salario);
            if (data.email === this.currentUser.email) delete data.email;

            if (Object.keys(data).length > 0) {
                await window.grindx.api.put('/auth/me', data);
                Object.assign(this.currentUser, data);
            }

            window.parent.postMessage('profile-saved', '*');
            this.showToast('Dados salvos com sucesso!', 'success');
        } catch (err) {
            const msg = err.message || 'Erro ao salvar dados.';
            if (msg.toLowerCase().includes('email') || msg.toLowerCase().includes('e-mail')) {
                this.emailError = msg;
            } else {
                this.showToast(msg, 'error');
            }
        } finally {
            this.savingProfile = false;
        }
    }

    async savePassword() {
        this.savingPassword = true;
        this.passwordError = '';

        try {
            if (!this.currentPassword || !this.newPassword || !this.confirmPassword) {
                this.passwordError = 'Preencha todos os campos de senha.';
                return;
            }

            if (this.newPassword !== this.confirmPassword) {
                this.passwordError = 'Nova senha e confirmação não conferem.';
                return;
            }
            if (this.newPassword.length < 6) {
                this.passwordError = 'Nova senha deve ter no mínimo 6 caracteres.';
                return;
            }

            await window.grindx.api.post('/auth/change-password', {
                current_password: this.currentPassword,
                new_password: this.newPassword,
            });

            this.currentPassword = '';
            this.newPassword = '';
            this.confirmPassword = '';
            this.passwordModalOpen = false;
            window.parent.postMessage('profile-saved', '*');
            window.parent.location.reload();
        } catch (err) {
            const msg = err.message || 'Erro ao alterar senha.';
            if (msg.toLowerCase().includes('senha') || msg.toLowerCase().includes('password')) {
                this.passwordError = msg;
            } else {
                this.showToast(msg, 'error');
            }
        } finally {
            this.savingPassword = false;
        }
    }

    async savePreferences() {
        this.savingPreferences = true;

        try {
            const updateData = {};

            if (this.selectedTheme && this.selectedTheme !== window.grindx.theme.theme) {
                window.grindx.theme.theme = this.selectedTheme;
                window.grindx.storage.set('grindx_theme', this.selectedTheme);
                window.grindx.theme.apply();
                window.parent.postMessage('theme-changed', '*');
                updateData.theme_preference = this.selectedTheme;
            }

            const currentLayout = window.parent.grindx?.storage?.get('grindx_layout') || '';
            if (this.selectedLayout && this.selectedLayout !== currentLayout) {
                window.parent.grindx.storage.set('grindx_layout', this.selectedLayout);
                updateData.layout_preference = this.selectedLayout;
                window.parent.postMessage('layout-changed', '*');
            }

            const currentMobileLayout = window.parent.grindx?.storage?.get('grindx_layout_mobile') || '';
            if (this.selectedMobileLayout && this.selectedMobileLayout !== currentMobileLayout) {
                window.parent.grindx.storage.set('grindx_layout_mobile', this.selectedMobileLayout);
                updateData.layout_mobile_preference = this.selectedMobileLayout;
                window.parent.postMessage('layout-mobile-changed', '*');
            }

            if (Object.keys(updateData).length > 0) {
                await window.grindx.api.put('/auth/me', updateData);
            }

            this.preferencesModalOpen = false;
            window.parent.postMessage('profile-saved', '*');
            window.parent.location.reload();
        } catch (err) {
            this.showToast(err.message || 'Erro ao salvar preferências.', 'error');
        } finally {
            this.savingPreferences = false;
        }
    }

    async lookupCbo() {
        const cbo = this.profileForm.cbo.replace(/\D/g, '').slice(0, 6);
        if (cbo.length < 4) return;
        try {
            const xml = await window.grindx.api.get('/cbo/' + cbo);
            const parser = new DOMParser();
            const doc = parser.parseFromString(xml, 'text/xml');
            const desc = doc.querySelector('descricao');
            if (desc && desc.textContent) {
                this.profileForm.cargo = desc.textContent;
            } else {
                this.showToast('CBO não encontrado.', 'error');
            }
        } catch (e) {
            this.showToast('Erro ao consultar CBO.', 'error');
        }
    }

    async lookupCep() {
        const cep = this.profileForm.cep.replace(/\D/g, '').slice(0, 8);
        if (cep.length < 8) return;
        try {
            const data = await window.grindx.api.get('/cep/' + cep);
            if (data.logradouro) this.profileForm.endereco = data.logradouro;
            if (data.bairro) this.profileForm.bairro = data.bairro;
            if (data.localidade) this.profileForm.cidade = data.localidade;
            if (data.uf) this.profileForm.uf = data.uf;
            if (!data.logradouro) this.showToast('CEP não encontrado.', 'error');
        } catch (e) {
            this.showToast('Erro ao consultar CEP.', 'error');
        }
    }

    /** Navegação por Enter dentro do form (comportamento legado, nós estáticos). */
    setupEnterNavigation() {
        const focusable = document.querySelectorAll('#profileForm input, #profileForm select, #profileForm button, .modal-dialog input');
        focusable.forEach(el => {
            el.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (el.id === 'profileCbo') this.lookupCbo();
                if (el.id === 'profileCep') this.lookupCep();
                let next = false;
                for (const f of focusable) {
                    if (f.disabled) continue;
                    if (next) { f.focus(); break; }
                    if (f === el) next = true;
                }
            });
        });
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xProfile', () => {
        const controller = new ProfileController();
        window.profileControllerInstance = controller; // o listener de mensagens abaixo sincroniza o tema
        return controller;
    });
});

// O pai avisa quando o tema muda por outro caminho — sincroniza o toggle
window.addEventListener('message', (e) => {
    if (e.data === 'theme-changed' && window.profileControllerInstance) {
        window.profileControllerInstance.selectedTheme = window.grindx.theme.theme;
    }
});
