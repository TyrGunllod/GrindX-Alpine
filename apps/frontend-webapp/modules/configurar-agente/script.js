/**
 * Módulo Configurar Agente — importa manuais Markdown para o assistente de IA.
 *
 * Chama diretamente a API do Agente de IA (porta 8003), configurável via
 * window.__GRINDX_AGENT_URL no deploy.
 */
class ConfigurarAgenteController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        this.agentUrl = (window.__GRINDX_AGENT_URL || 'http://localhost:8003').replace(/\/+$/, '');

        // Estado reativo (Alpine)
        this.modules = [];
        this.moduleSlug = '';
        this.manuais = [];
        this.manuaisLoading = false;
        this.manuaisError = '';
        this.importing = false;
    }

    async init() {
        if (!this.requireAuth('../../index.html')) return;

        this.setBadgeVersao();
        await this.loadModules();
        await this.loadIndexedManuals();
    }

    // Getters — lógica de template fica no controller (build CSP)
    get manuaisReady() {
        return !this.manuaisLoading && !this.manuaisError;
    }

    get manuaisVazios() {
        return this.manuaisReady && this.manuais.length === 0;
    }

    async loadModules() {
        try {
            const modules = await window.grindx.api.get('/portal/modules/available');
            this.modules = (modules || []).filter(m => m && m.slug);
        } catch (e) {
            this.modules = [];
            this.toastError(e);
        }
    }

    async importManual() {
        const fileInput = document.getElementById('fileInput');
        const file = fileInput.files && fileInput.files[0];

        if (!this.moduleSlug) { this.toastWarning('Selecione o módulo do ERP.'); return; }
        if (!file) { this.toastWarning('Selecione o arquivo do manual.'); return; }

        this.importing = true;
        try {
            const content = await this.readFile(file);
            await this.ingest(this.moduleSlug, file.name, content);
            this.toastSuccess('Manual "' + file.name + '" importado.');
            fileInput.value = '';
            await this.loadIndexedManuals();
        } catch (e) {
            this.toastError(e);
        } finally {
            this.importing = false;
        }
    }

    readFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Falha ao ler ' + file.name));
            reader.readAsText(file);
        });
    }

    async ingest(module, filename, content) {
        const resp = await fetch(this.agentUrl + '/v1/agente/manuais', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ module, filename, content })
        });
        if (!resp.ok) {
            let detail = 'HTTP ' + resp.status;
            try { detail = (await resp.json()).detail || detail; } catch (e) { /* ignore */ }
            throw new Error(detail);
        }
        return resp.json();
    }

    async loadIndexedManuals() {
        this.manuaisLoading = true;
        this.manuaisError = '';
        try {
            const resp = await fetch(this.agentUrl + '/v1/agente/manuais');
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            const data = await resp.json();
            this.manuais = data.manuais || [];
        } catch (e) {
            this.manuais = [];
            this.manuaisError = 'Não foi possível conectar ao Agente de IA (porta 8003).';
        } finally {
            this.manuaisLoading = false;
        }
    }

    async deleteManual(module, filename) {
        if (!window.confirm('Remover o manual "' + filename + '" do módulo "' + module + '"?')) return;
        try {
            const url = this.agentUrl + '/v1/agente/manuais?module=' +
                encodeURIComponent(module) + '&filename=' + encodeURIComponent(filename);
            const resp = await fetch(url, { method: 'DELETE' });
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            this.toastSuccess('Manual removido.');
            await this.loadIndexedManuals();
        } catch (e) {
            this.toastError(e);
        }
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xAgente', () => new ConfigurarAgenteController());
});
