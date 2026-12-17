/**
 * MENSAGENS MODULE — GrindX
 * Lista, envia e responde mensagens internas; marca como lida; arquiva; anexa arquivos.
 *
 * Padrão Alpine CSP: lista/thread em x-for/x-text (x-text escapa — escapeHtml sai);
 * broadcast e caixa de resposta reativos; inputs de arquivo e bridge ficam imperativos.
 */

class MensagensController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        this.PAGE_SIZE = 20;

        // Estado reativo (Alpine)
        this.page = 1;
        this.totalPages = 0;
        this.status = 'todas';
        this.ordem = 'decrescente';
        this.mensagens = [];
        this.listaErro = '';
        this.view = 'lista';
        this.threadId = null;
        this.threadTitulo = '';
        this.threadItens = [];
        this.threadAcaoUrl = null;
        this.podeResponder = true;
        this.composeOpen = false;
        this.composeForm = this._defaultComposeForm();
        this.composeFiles = [];
        this.replyFiles = [];
        this.destinatarios = [];
        this.isAdmin = false;
        this.enviando = false;
        this.respostaTexto = '';
    }

    _defaultComposeForm() {
        return { destinatario_id: '', titulo: '', texto: '', categoria: 'DIRETA', url_acao: '', broadcast: false };
    }

    async init() {
        if (!this.requireAuth('../../index.html')) return;
        this.setBadgeVersao();
        this.isAdmin = window.grindx.session.getUserProfile().role === 'admin';
        this.bindEvents();
        await this.carregarDestinatarios();
        await this.loadLista();
    }

    bindEvents() {
        // Inputs de arquivo ficam imperativos (nós estáticos, sem estado ligado)
        document.getElementById('composeAnexos').addEventListener('change', (e) => {
            this.composeFiles = Array.from(e.target.files || []);
        });
        document.getElementById('respostaAnexos').addEventListener('change', (e) => {
            this.replyFiles = Array.from(e.target.files || []);
        });
    }

    // Getters — lógica de template fica no controller (build CSP)
    get listaVazia() {
        return !this.listaErro && this.mensagens.length === 0;
    }

    get canBroadcast() {
        return this.isAdmin && (this.composeForm.categoria === 'SISTEMA' || this.composeForm.categoria === 'AVISO');
    }

    get categoriaOptions() {
        // Apenas administradores podem enviar Aviso ou mensagem do Sistema
        return this.isAdmin
            ? [{ value: 'DIRETA', label: 'Direta' }, { value: 'AVISO', label: 'Aviso' }, { value: 'SISTEMA', label: 'Sistema' }]
            : [{ value: 'DIRETA', label: 'Direta' }];
    }

    onCategoriaChange() {
        // broadcast não pode ficar obsoleto: esconde o checkbox e desmarca
        if (!this.canBroadcast) this.composeForm.broadcast = false;
    }

    get pageLabel() {
        return `Página ${this.page} de ${this.totalPages}`;
    }

    onFilterChange() {
        this.page = 1;
        this.loadLista();
    }

    changePage(delta) {
        const next = this.page + delta;
        if (next < 1 || next > this.totalPages) return;
        this.page = next;
        this.loadLista();
    }

    async carregarDestinatarios() {
        try {
            const data = await window.grindx.api.get('/mensagens/destinatarios', { page_size: 100 });
            const me = window.grindx.session.getUserProfile();
            this.destinatarios = (data.items || []).filter((u) => String(u.id) !== String(me.id));
        } catch (err) {
            console.error('Erro ao carregar destinatários:', err);
        }
    }

    async loadLista() {
        try {
            const data = await window.grindx.api.get('/mensagens', {
                status: this.status,
                ordem: this.ordem,
                page: this.page,
                page_size: this.PAGE_SIZE
            });
            this.mensagens = data.items || [];
            this.totalPages = data.total_pages || 0;
            if (window.grindx.mensagens) window.grindx.mensagens.refresh();
        } catch (err) {
            console.error('Erro ao carregar mensagens:', err);
            this.mensagens = [];
            this.listaErro = 'Erro ao carregar mensagens.';
        }
    }

    getCurrentUserId() {
        try {
            const p = window.grindx.session.getUserProfile();
            return String(p.id || p.sub || '');
        } catch (_) { return ''; }
    }

    isMensagemNaoLida(m) {
        return !m.lida_em && String(m.destinatario_id) === this.getCurrentUserId();
    }

    temAtividadeNaoLida(m) {
        // Backend calcula corretamente para remetente e destinatário (inclui respostas)
        if (typeof m.nao_lida === 'boolean') return m.nao_lida;
        return !m.lida_em;
    }

    catClass(m) {
        return (m.categoria || 'DIRETA').toUpperCase();
    }

    async abrirThread(mensagemId) {
        this.threadId = mensagemId;
        try {
            const itens = await window.grindx.api.get(`/mensagens/${mensagemId}/thread`);
            this.threadItens = itens || [];
            const raiz = this.threadItens.find((m) => m.id === Number(mensagemId))
                || this.threadItens.find((m) => !m.resposta_a_id)
                || this.threadItens[0];
            this.threadTitulo = raiz ? raiz.titulo : '';
            // SISTEMA/AVISO não podem ser respondidos
            const isSystem = !!raiz && (raiz.categoria === 'SISTEMA' || raiz.categoria === 'AVISO');
            this.podeResponder = !isSystem;
            this.threadAcaoUrl = raiz?.url_acao || null;
            this.view = 'thread';
            // Marca lida em background e recarrega lista + thread (a renderização reflete)
            window.grindx.api.patch(`/mensagens/${mensagemId}/thread/lida`).then(() => {
                if (window.grindx.notifyMensagens) window.grindx.notifyMensagens();
                this.loadLista();
            }).catch((err) => console.warn('Falha ao marcar thread lida:', err));
        } catch (err) {
            console.error('Erro ao abrir thread:', err);
        }
    }

    isMsgPrincipal(m) {
        return m.id === Number(this.threadId);
    }

    voltarLista() {
        this.view = 'lista';
        this.threadId = null;
        this.loadLista();
    }

    async toggleArquivar(m) {
        try {
            const msg = await window.grindx.api.patch(`/mensagens/${m.id}/arquivar`, {
                arquivar: !m.arquivada_em
            });
            if (msg && window.grindx.mensagens) window.grindx.mensagens.refresh();
            this.loadLista();
        } catch (err) {
            this.toastError(err);
        }
    }

    abrirModal() {
        this.composeForm = this._defaultComposeForm();
        this.composeFiles = [];
        this.composeOpen = true;
    }

    fecharModal() {
        this.composeOpen = false;
    }

    async enviarMensagem() {
        const f = this.composeForm;
        const titulo = f.titulo.trim();
        const texto = f.texto.trim();
        const url_acao = f.url_acao.trim() || null;
        const destinatario_id = Number(f.destinatario_id);

        if (!titulo || !texto) {
            this.toastWarning('Preencha título e texto.');
            return;
        }
        this.enviando = true;
        try {
            if (f.broadcast) {
                const data = await window.grindx.api.post('/mensagens/broadcast', {
                    titulo, texto, categoria: f.categoria, url_acao
                });
                this.fecharModal();
                this.toastSuccess(`Mensagem enviada para ${data.count} usuário(s)!`);
                if (window.grindx.notifyMensagens) window.grindx.notifyMensagens();
                if (this.status !== 'todas') {
                    this.status = 'todas';
                }
                await this.loadLista();
                return;
            }
            if (!destinatario_id) {
                this.toastWarning('Selecione o destinatário.');
                return;
            }
            const msg = await window.grindx.api.post('/mensagens', {
                destinatario_id, titulo, texto, categoria: f.categoria, url_acao
            });
            await this.uploadAnexos(msg.id, this.composeFiles);
            this.fecharModal();
            this.toastSuccess('Mensagem enviada!');
            if (window.grindx.notifyMensagens) window.grindx.notifyMensagens();
            if (this.status !== 'todas') {
                this.status = 'todas';
            }
            await this.loadLista();
        } catch (err) {
            this.toastError(err);
        } finally {
            this.enviando = false;
        }
    }

    async enviarResposta() {
        const texto = (this.respostaTexto || '').trim();
        if (!texto) {
            this.toastWarning('Escreva a resposta.');
            return;
        }
        try {
            const resp = await window.grindx.api.post(`/mensagens/${this.threadId}/respostas`, { texto });
            await this.uploadAnexos(resp.id, this.replyFiles);
            this.respostaTexto = '';
            this.replyFiles = [];
            if (window.grindx.notifyMensagens) window.grindx.notifyMensagens();
            await this.abrirThread(this.threadId);
        } catch (err) {
            this.toastError(err);
        }
    }

    async uploadAnexos(mensagemId, files) {
        for (const file of files) {
            const form = new FormData();
            form.append('file', file);
            await window.grindx.api.post(`/mensagens/${mensagemId}/anexos`, form, { rawBody: true });
        }
    }

    async downloadAnexo(mensagemId, anexoId, nome) {
        try {
            const blob = await window.grindx.api.get(
                `/mensagens/${mensagemId}/anexos/${anexoId}/download`, {}, { parse: 'blob' }
            );
            const objUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = nome;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(objUrl);
        } catch (err) {
            this.toastError(err);
        }
    }

    removeComposeFile(index) {
        this.composeFiles.splice(index, 1);
    }

    removeReplyFile(index) {
        this.replyFiles.splice(index, 1);
    }

    irParaAcao() {
        if (this.threadAcaoUrl && window.grindx.navegarPara) {
            window.grindx.navegarPara(this.threadAcaoUrl);
        }
    }

    formatDate(value) {
        if (!value) return '—';
        const date = new Date(value);
        return isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR');
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xMensagens', () => new MensagensController());
});
