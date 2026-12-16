/**
 * AUDITORIA MODULE — GrindX
 * Exibe logs de alterações no banco e o tempo de uso (sessões) dos usuários.
 * Somente leitura — consome GET /v1/audit/logs e GET /v1/audit/sessoes.
 *
 * Padrão Alpine CSP (piloto da migração): estado reativo no controller,
 * templates no HTML. O Alpine chama init() por si — construtor não invoca init.
 */

class AuditoriaController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        this.PAGE_SIZE = 20;

        this.logs = [];
        this.sessoes = [];
        this.logsPage = 1;
        this.sessoesPage = 1;
        this.logsTotalPages = 0;
        this.sessoesTotalPages = 0;
        this.logsTotal = 0;
        this.sessoesTotal = 0;
        this.logsErro = '';
        this.sessoesErro = '';
    }

    async init() {
        if (!this.requireAuth('../../index.html')) return;
        this.setBadgeVersao();
        await Promise.all([this.loadLogs(), this.loadSessoes()]);
    }

    // Getters — lógica de template fica aqui (build CSP só aceita expressões simples no HTML)
    get logsVazios() {
        return this.logs.length === 0;
    }

    get sessoesVazios() {
        return this.sessoes.length === 0;
    }

    get logsTotalLabel() {
        return `${this.logsTotal} registro(s)`;
    }

    get sessoesTotalLabel() {
        return `${this.sessoesTotal} sessão(ões)`;
    }

    get logsPageInfo() {
        return `Página ${this.logsPage} de ${this.logsTotalPages}`;
    }

    get sessoesPageInfo() {
        return `Página ${this.sessoesPage} de ${this.sessoesTotalPages}`;
    }

    async loadLogs() {
        try {
            const data = await window.grindx.api.get('/audit/logs', { page: this.logsPage, page_size: this.PAGE_SIZE });
            this.logs = data.items || [];
            this.logsTotalPages = data.total_pages || 0;
            this.logsTotal = data.total;
            this.logsErro = '';
        } catch (err) {
            console.error('Erro ao carregar logs de auditoria:', err);
            // limpa as linhas: comportamento do DataTable.renderEmpty antigo —
            // sem isso, dado obsoleto fica na tela sem feedback (o x-if de vazio não dispara)
            this.logs = [];
            this.logsErro = 'Erro ao carregar logs de auditoria.';
        }
    }

    async loadSessoes() {
        try {
            const data = await window.grindx.api.get('/audit/sessoes', { page: this.sessoesPage, page_size: this.PAGE_SIZE });
            this.sessoes = data.items || [];
            this.sessoesTotalPages = data.total_pages || 0;
            this.sessoesTotal = data.total;
            this.sessoesErro = '';
        } catch (err) {
            console.error('Erro ao carregar sessões de uso:', err);
            this.sessoes = [];
            this.sessoesErro = 'Erro ao carregar sessões de uso.';
        }
    }

    changeLogsPage(delta) {
        const next = this.logsPage + delta;
        if (next < 1 || next > this.logsTotalPages) return;
        this.logsPage = next;
        this.loadLogs();
    }

    changeSessoesPage(delta) {
        const next = this.sessoesPage + delta;
        if (next < 1 || next > this.sessoesTotalPages) return;
        this.sessoesPage = next;
        this.loadSessoes();
    }

    // Formatação em texto — x-text escapa sozinho, sem escapeHtml
    formatDate(value) {
        if (!value) return '—';
        const date = new Date(value);
        return isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR');
    }

    formatDuracao(segundos) {
        if (segundos === null || segundos === undefined) return '—';
        const total = Math.max(0, Math.round(segundos));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        if (h > 0) return `${h}h ${m}min`;
        if (m > 0) return `${m}min ${s}s`;
        return `${s}s`;
    }

    usuarioLabel(item) {
        if (!item.user_id) return '—'; // logs de sistema (remetente NULL) não têm usuário
        return item.usuario_nome_completo || item.usuario_username || ('#' + item.user_id);
    }

    formatEntidade(log) {
        return log.entidade + (log.entidade_id ? ' #' + log.entidade_id : '');
    }

    temCampos(log) {
        return log.campos_alterados && log.campos_alterados.length > 0;
    }

    acaoLabel(acao) {
        const labels = { insert: 'Inserção', update: 'Alteração', delete: 'Exclusão' };
        return labels[acao] || acao;
    }

    acaoClass(acao) {
        const classes = { insert: 'success', update: 'warning', delete: 'danger' };
        return classes[acao] || 'muted';
    }

    motivoLabel(motivo) {
        const labels = { logout: 'Logout', inativo: 'Inatividade', expirado: 'Sessão expirada' };
        return labels[motivo] || motivo;
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xAuditoria', () => new AuditoriaController());
});
