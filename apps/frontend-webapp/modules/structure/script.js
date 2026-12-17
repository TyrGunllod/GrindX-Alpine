/**
 * Módulo de Gestão de Estrutura - Versão Full CRUD
 * Gerencia Abas e Módulos com Edição e Exclusão.
 *
 * Padrão Alpine CSP: formulários e modais reativos (x-model/x-show); a árvore
 * de estrutura fica imperativa — recursão não cabe em template Alpine e o CSS
 * ancora no aninhamento/margin-left. As strings de render não contêm
 * atributos x-* (não seriam hidratados) e escapam com escapeHtml.
 */

class StructureController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        this.container = document.getElementById('structureContainer');

        this.data = [];
        this.currentAbaId = null;
        this.currentModuloId = null;

        // Estado reativo (modais/forms)
        this.abaModalOpen = false;
        this.moduloModalOpen = false;
        this.pickerOpen = false;
        this.abaModalTitle = 'Gerenciar Aba';
        this.moduloModalTitle = 'Gerenciar Módulo';
        this.savingAba = false;
        this.savingModulo = false;
        this.moduloReadonly = false;
        this.abaFormState = this._defaultAbaForm();
        this.moduloFormState = this._defaultModuloForm();
        this.pickerQuery = '';
        this.pickerModules = [];
        this.pickerLoading = false;
        this.pickerError = '';
    }

    async init() {
        if (!this.requireAuth('../../index.html')) return;
        this.setBadgeVersao();
        this.bindEvents();
        await this.loadStructure();
    }

    _defaultAbaForm() {
        return { nome: '', ordem: 0, icone: 'fas fa-folder', parent_id: '' };
    }

    _defaultModuloForm() {
        return { url: '', aba_id: '', nome: '', slug: '', ordem: 0, role_minima: 'operador', icone: 'fas fa-cube' };
    }

    bindEvents() {
        this.container.addEventListener('click', (e) => this.handleActionClick(e));
    }

    // Getters — lógica de template fica no controller (build CSP)
    get iconGroups() {
        const labels = { coding: 'Coding', devices: 'Devices', design: 'Design', files: 'Files', users: 'Users', alert: 'Alert', business: 'Business', charts: 'Charts', communication: 'Communication', editing: 'Editing', logistics: 'Logistics', maps: 'Maps' };
        return Object.entries(window.grindx.constants.ICON_CATEGORIES).map(([cat, icons]) => ({ cat, label: labels[cat] || cat, icons }));
    }

    get abaDestinoOptions() {
        const build = (list, depth) => (list || []).flatMap(a => (
            [{ id: a.id, label: '-- '.repeat(depth) + a.nome }, ...build(a.children, depth + 1)]
        ));
        return build(this.data, 0);
    }

    get abaParentOptions() {
        return (this.data || []).filter(a => !a.parent_id).map(a => ({ id: a.id, label: a.nome }));
    }

    get pickerReady() {
        return !this.pickerLoading && !this.pickerError;
    }

    get pickerItems() {
        const q = this.pickerQuery.toLowerCase();
        if (!q) return this.pickerModules;
        return this.pickerModules.filter(m =>
            m.nome.toLowerCase().includes(q) || m.url.toLowerCase().includes(q)
        );
    }

    async loadStructure() {
        window.grindx.components.LoadingSpinner.setContainerState(
            this.container,
            window.grindx.components.LoadingSpinner.create('Carregando estrutura...')
        );

        try {
            this.data = await window.grindx.api.get('/portal/menu');
            if (Array.isArray(this.data) && this.data.length) {
                this.renderStructure(this.data);
            } else {
                window.grindx.components.LoadingSpinner.setContainerState(
                    this.container,
                    window.grindx.components.LoadingSpinner.createEmpty({
                        icon: 'fas fa-folder-open',
                        title: 'Nenhuma estrutura cadastrada.'
                    })
                );
            }
        } catch (err) {
            console.error('Falha ao carregar estrutura:', err);
            window.grindx.components.LoadingSpinner.setContainerState(
                this.container,
                window.grindx.components.LoadingSpinner.createEmpty({
                    icon: 'fas fa-triangle-exclamation',
                    title: window.grindx.components.LoadingSpinner.toUserMessage(err)
                })
            );
        }
    }

    renderStructure(abas) {
        this.container.innerHTML = abas.map(aba => this._renderAbaCard(aba, 0)).join('');
    }

    _renderAbaCard(aba, depth) {
        const indent = depth * 16;
        const items = [
            ...(aba.children || []).map(c => ({ ...c, _tipo: 'aba' })),
            ...(aba.modulos || []).map(m => ({ ...m, _tipo: 'modulo' }))
        ].sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));

        return `
            <div class="aba-card" style="margin-left: ${indent}px${depth > 0 ? '; border-left: 3px solid var(--primary)' : ''}">
                <header class="aba-header">
                    <h3><i class="${aba.icone}"></i> ${window.grindx.escapeHtml(aba.nome)}</h3>
                    <div class="actions-group">
                        <button class="btn-icon" data-action="edit-aba" data-id="${aba.id}" title="Editar"><i class="fas fa-edit"></i></button>
                        ${this.isProtectedAba(aba.nome) ? '' :
                            `<button class="btn-icon text-danger" data-action="delete-aba" data-id="${aba.id}" title="Excluir"><i class="fas fa-trash"></i></button>`}
                    </div>
                </header>
                <div class="modulos-list">
                    ${items.map(item => item._tipo === 'aba' ? `
                        ${this._renderAbaCard(item, depth + 1)}
                    ` : `
                        <div class="modulo-item" style="margin-left: ${(depth + 1) * 16}px">
                            <div class="modulo-info">
                                <strong>${window.grindx.escapeHtml(item.nome)}</strong>
                                <span class="modulo-url">${window.grindx.escapeHtml(item.url)}</span>
                                ${item.ordem != null ? `<span class="modulo-ordem">Ordem: ${item.ordem}</span>` : ''}
                            </div>
                            <div class="actions-group">
                                <button class="btn-icon" data-action="edit-mod" data-id="${item.id}" data-aba-id="${aba.id}"><i class="fas fa-pen"></i></button>
                                ${this.isProtectedModule(item.nome) || this.isProtectedAba(aba.nome) ? '' :
                                    `<button class="btn-icon text-danger" data-action="delete-mod" data-id="${item.id}"><i class="fas fa-trash"></i></button>`}
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    handleActionClick(e) {
        const btn = e.target.closest('button');
        if (!btn) return;

        const { action, id, abaId } = btn.dataset;
        if (action === 'edit-aba') this.editAba(id);
        if (action === 'delete-aba') this.deleteAba(id);
        if (action === 'edit-mod') this.editModulo(id, abaId);
        if (action === 'delete-mod') this.deleteModulo(id);
    }

    // --- Lógica de Abas ---

    _findAbaById(list, id) {
        for (const a of list) {
            if (a.id == id) return a;
            if (a.children) {
                const found = this._findAbaById(a.children, id);
                if (found) return found;
            }
        }
        return null;
    }

    _findAbaWithMod(list, id) {
        for (const a of list) {
            if (a.modulos && a.modulos.some(m => m.id == id)) return a;
            if (a.children) {
                const found = this._findAbaWithMod(a.children, id);
                if (found) return found;
            }
        }
        return null;
    }

    editAba(id) {
        const aba = this._findAbaById(this.data, id);
        if (!aba) return;
        this.currentAbaId = id;
        this.abaFormState = {
            nome: aba.nome,
            ordem: aba.ordem,
            icone: aba.icone || 'fas fa-folder',
            parent_id: aba.parent_id || '',
        };
        this.openAbaModal('Editar Aba');
    }

    async saveAba() {
        if (!this.validateAbaForm()) return;

        const params = {
            nome: this.abaFormState.nome,
            icone: this.abaFormState.icone,
            ordem: this.abaFormState.ordem,
        };
        if (this.abaFormState.parent_id) params.parent_id = this.abaFormState.parent_id;

        const method = this.currentAbaId ? 'PUT' : 'POST';
        const endpoint = this.currentAbaId ? `/portal/abas/${this.currentAbaId}` : '/portal/abas';
        this.savingAba = true;
        try {
            await window.grindx.api.request(endpoint, { method, params });
            await this.loadStructure();
            this.toastSuccess('Aba salva com sucesso.');
            this.closeModals();
            window.parent.postMessage('sidebar-update', '*');
        } catch (err) {
            this.toastError(err);
        } finally {
            this.savingAba = false;
        }
    }

    async deleteAba(id) {
        const aba = this._findAbaById(this.data, id);
        if (aba && this.isProtectedAba(aba.nome)) {
            window.grindx.components.LoadingSpinner.toast(
                `A aba "${aba.nome}" é essencial para o sistema e não pode ser excluída.`,
                'warning'
            );
            return;
        }
        if (!confirm('Excluir esta aba e todos os seus módulos?')) return;
        try {
            await window.grindx.api.delete(`/portal/abas/${id}`);
            await this.loadStructure();
            this.toastSuccess('Aba excluída com sucesso.');
            window.parent.postMessage('sidebar-update', '*');
        } catch (err) {
            this.toastError(err);
        }
    }

    // --- Lógica de Módulos ---

    editModulo(id, abaId) {
        const aba = this._findAbaById(this.data, abaId);
        if (!aba) return;
        const mod = aba.modulos.find(m => m.id == id);
        if (!mod) return;
        this.currentModuloId = id;
        this.moduloFormState = {
            url: mod.url,
            aba_id: String(abaId),
            nome: mod.nome,
            slug: mod.slug,
            ordem: mod.ordem != null ? mod.ordem : 0,
            role_minima: mod.role_minima || 'operador',
            icone: mod.icone || 'fas fa-cube',
        };
        this.moduloReadonly = true;
        this.openModuloModal('Editar Módulo');
    }

    async saveModulo() {
        const f = this.moduloFormState;
        this.savingModulo = true;
        try {
            if (this.currentModuloId) {
                if (!f.nome.trim()) {
                    window.grindx.components.LoadingSpinner.toast('Informe o nome do módulo.', 'warning');
                    return;
                }
                await window.grindx.api.request(`/portal/modulos/${this.currentModuloId}`, {
                    method: 'PUT',
                    params: {
                        nome: f.nome,
                        aba_id: f.aba_id,
                        role_minima: f.role_minima || 'operador',
                        ordem: parseInt(f.ordem) || 0,
                        icone: f.icone || 'fas fa-cube',
                    }
                });
                await this.loadStructure();
                this.toastSuccess('Módulo salvo com sucesso.');
                this.closeModals();
                window.parent.postMessage('sidebar-update', '*');
                return;
            }

            if (!this.validateModuloForm()) return;

            await window.grindx.api.request('/portal/modulos', {
                method: 'POST',
                params: {
                    nome: f.nome,
                    slug: f.slug,
                    url: f.url,
                    icone: f.icone || 'fas fa-cube',
                    aba_id: f.aba_id,
                    role_minima: f.role_minima || 'operador',
                    ordem: parseInt(f.ordem) || 0,
                }
            });
            await this.loadStructure();
            this.toastSuccess('Módulo criado com sucesso.');
            this.closeModals();
            window.parent.postMessage('sidebar-update', '*');
        } catch (err) {
            this.toastError(err);
        } finally {
            this.savingModulo = false;
        }
    }

    async deleteModulo(id) {
        const aba = this._findAbaWithMod(this.data, id);
        const mod = aba?.modulos?.find(m => m.id == id);
        if (mod) {
            if (this.isProtectedModule(mod.nome) || (aba && this.isProtectedAba(aba.nome))) {
                window.grindx.components.LoadingSpinner.toast(
                    `O módulo "${mod.nome}" é protegido e não pode ser excluído.`,
                    'warning'
                );
                return;
            }
        }
        if (!confirm('Excluir este módulo?')) return;
        try {
            await window.grindx.api.delete(`/portal/modulos/${id}`);
            await this.loadStructure();
            this.toastSuccess('Módulo excluído com sucesso.');
            window.parent.postMessage('sidebar-update', '*');
        } catch (err) {
            this.toastError(err);
        }
    }

    isProtectedAba(nome) {
        return window.grindx.constants.PROTECTED_ABA_NAMES.includes(nome.toLowerCase());
    }

    isProtectedModule(nome) {
        return window.grindx.constants.PROTECTED_MODULE_NAMES.includes(nome.toLowerCase());
    }

    validateAbaForm() {
        const result = window.grindx.validation.validateSchema('portalAba');

        if (!result.valid) {
            window.grindx.components.LoadingSpinner.toast('Revise os campos destacados.', 'warning');
        }

        return result.valid;
    }

    validateModuloForm() {
        const result = window.grindx.validation.validateSchema('portalModulo');

        if (!result.valid) {
            window.grindx.components.LoadingSpinner.toast('Revise os campos destacados.', 'warning');
        }

        return result.valid;
    }

    openAbaModal(title = 'Nova Aba') {
        this.abaModalTitle = title;
        this.abaModalOpen = true;
    }

    openModuloModal(title = 'Novo Módulo') {
        this.moduloModalTitle = title;
        this.moduloReadonly = false;
        this.moduloModalOpen = true;
    }

    closeModals() {
        this.abaModalOpen = false;
        this.moduloModalOpen = false;
        this.pickerOpen = false;
        this.resetForms();
    }

    resetForms() {
        window.grindx.validation.clearForm(document.getElementById('abaForm'));
        window.grindx.validation.clearForm(document.getElementById('moduloForm'));
        this.abaFormState = this._defaultAbaForm();
        this.moduloFormState = this._defaultModuloForm();
        this.currentAbaId = null;
        this.currentModuloId = null;
        this.moduloReadonly = false;
    }

    // --- Picker de módulos disponíveis ---

    async openPickerModal() {
        this.pickerOpen = true;
        this.pickerQuery = '';
        this.pickerLoading = true;
        this.pickerError = '';
        this.pickerModules = [];

        try {
            const modules = await window.grindx.api.get('/portal/modules/available');
            this.pickerModules = modules || [];
        } catch (err) {
            this.pickerError = 'Erro ao carregar módulos.';
        } finally {
            this.pickerLoading = false;
        }
    }

    pickAbaIcon(icon) {
        this.abaFormState.icone = icon;
    }

    pickModIcon(icon) {
        this.moduloFormState.icone = icon;
    }

    selectModule(slug) {
        const mod = this.pickerModules.find(m => m.slug === slug);
        if (!mod) return;
        this.moduloFormState.url = mod.url;
        this.moduloFormState.nome = mod.nome;
        this.moduloFormState.slug = mod.slug;
        this.pickerOpen = false;
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xStructure', () => new StructureController());
});
