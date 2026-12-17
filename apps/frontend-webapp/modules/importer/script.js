class ImporterController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        // Estado reativo (Alpine)
        this.modules = [];
        this.instalados = [];
        this.loading = false;
        this.modalOpen = false;
        this.currentSlug = null;
        this.currentAction = 'import';
        this.modalTitle = 'Importar Módulo';
        this.modalMsg = '';
        this.confirmLabel = 'Importar';
        this.confirmDisabled = false;
        this.logVisible = false;
        this.logSteps = [];
        this.waitingServer = false;
    }

    async init() {
        if (!this.requireAuth('../../index.html')) return;
        this.setBadgeVersao();
        await this.carregar();
    }

    // Getters — lógica de template fica no controller (build CSP)
    get modulesVazias() {
        return !this.loading && this.modules.length === 0;
    }

    get instaladosVazios() {
        return !this.loading && this.instalados.length === 0;
    }

    apiLabel(m) {
        return m.target_api === 'sqlserver' ? 'SQL Server' : 'PostgreSQL';
    }

    async carregar() {
        this.loading = true;
        try {
            var data = await window.grindx.api.get('/import/scan');
            this.modules = data.modules || [];
            this.instalados = data.instalados || [];
        } catch (err) {
            this.toastError(err);
        } finally {
            this.loading = false;
        }
    }

    abrirModal(action, slug) {
        this.currentSlug = slug;
        this.currentAction = action;
        var modulo = (this.modules || []).find(m => m.slug === slug) || {};
        var versao = (modulo.version || '-').replace(/[&<>"']/g, '');
        var messages = {
            import: {
                title: 'Importar Módulo',
                msg: '',
                btn: 'Importar',
            },
            update: {
                title: 'Atualizar Módulo',
                msg: 'Atualizar para a versão ' + versao + '? A aba, a ordem, as permissões e os dados serão preservados.',
                btn: 'Atualizar',
            },
            remove: {
                title: 'Remover Módulo',
                msg: 'Tem certeza que deseja remover este módulo? Os arquivos backend e frontend serão deletados.',
                btn: 'Remover',
            },
        };
        var cfg = messages[action] || messages.import;
        this.modalTitle = cfg.title;
        this.modalMsg = action === 'import' ? 'Confirme para importar este módulo.' : cfg.msg;
        this.confirmLabel = cfg.btn;
        this.confirmDisabled = false;
        this.logVisible = false;
        this.logSteps = [];
        this.waitingServer = false;
        this.modalOpen = true;
    }

    async confirmarImport() {
        var action = this.currentAction || 'import';
        var isRemove = action === 'remove';
        var labels = {
            import: ['Importando...', 'Importar', 'Módulo importado com sucesso!'],
            update: ['Atualizando...', 'Atualizar', 'Módulo atualizado com sucesso!'],
            remove: ['Removendo...', 'Remover', 'Módulo removido com sucesso!']
        };
        var label = labels[action];
        this.confirmDisabled = true;
        this.confirmLabel = label[0];
        this.logVisible = true;
        this.logSteps = [];
        this.waitingServer = true;

        try {
            var result;
            if (isRemove) {
                result = await window.grindx.api.delete('/import/' + this.currentSlug);
            } else {
                result = await window.grindx.api.post('/import/' + this.currentSlug);
            }

            this.logSteps = (result.steps || []).map(s => ({ text: '✓ ' + s, type: 'success' }));

            if (result.success) {
                this.logSteps.push({ text: label[2], type: 'success', bold: true });
                this.waitingServer = false;
                setTimeout(() => {
                    this.modalOpen = false;
                    this.carregar();
                }, 1500);
            } else {
                this.logSteps.push({ text: 'Falha: ' + (result.error || 'Erro desconhecido'), type: 'error', bold: true });
                this.waitingServer = false;
                this.confirmDisabled = false;
                this.confirmLabel = label[1];
            }
        } catch (err) {
            if (!isRemove) {
                // IMPORT_AUTO_RESTART=false: a API reinicia — aguarda e re-escaneia
                this.logSteps = [];
                this.waitingServer = true;
                await this.aguardarServidor(this.currentSlug, label);
            } else {
                this.logSteps = [{ text: 'Falha: ' + (err.message || 'Erro desconhecido'), type: 'error', bold: true }];
                this.waitingServer = false;
                this.confirmDisabled = false;
                this.confirmLabel = label[1];
            }
        }
    }

    async aguardarServidor(slug, label) {
        var maxTentativas = 30;
        var tentativa = 0;

        while (tentativa < maxTentativas) {
            await new Promise(r => setTimeout(r, 2000));
            tentativa++;

            try {
                var data = await window.grindx.api.get('/import/scan');
                var modulo = (data.modules || []).find(m => m.slug === slug);

                if (modulo && modulo.ja_importado) {
                    this.logSteps = [{ text: '✓ Módulo atualizado com sucesso!', type: 'success', bold: true }];
                    this.waitingServer = false;
                    this.confirmDisabled = false;
                    this.confirmLabel = this.currentAction === 'update' ? 'Atualizar' : 'Importar';
                    setTimeout(() => {
                        this.modalOpen = false;
                        this.carregar();
                    }, 1500);
                    return;
                }
                this.logSteps = [{ text: 'Aguardando servidor reiniciar... (' + tentativa + '/' + maxTentativas + ')', type: 'info', bold: true }];
            } catch (e) {
                this.logSteps = [{ text: 'Aguardando servidor reiniciar... (' + tentativa + '/' + maxTentativas + ')', type: 'info', bold: true }];
            }
        }

        this.logSteps = [{ text: 'Timeout: servidor não respondeu. Recarregue a página.', type: 'error', bold: true }];
        this.waitingServer = false;
        this.confirmDisabled = false;
        this.confirmLabel = this.currentAction === 'update' ? 'Atualizar' : 'Importar';
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xImporter', () => new ImporterController());
});
