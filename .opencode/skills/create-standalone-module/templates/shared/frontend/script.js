/**
 * Módulo {entity_name} — GrindX (padrão Alpine CSP)
 *
 * Regras do build CSP (ver SKILL.md 3.2): toda a lógica de template vive aqui
 * em getters/métodos; nos atributos HTML não existem arrow functions, template
 * literals, globais nem atribuição aninhada. Registro via alpine:init.
 */

var ICON_CATEGORIES={coding:['fas fa-code','fas fa-terminal','fas fa-bug','fas fa-cog','fas fa-wrench','fas fa-tools','fas fa-laptop-code','fas fa-code-branch','fas fa-tag','fas fa-tags','fas fa-key','fas fa-lock','fas fa-shield-alt','fas fa-database','fas fa-cloud','fas fa-server','fas fa-network-wired','fas fa-filter','fas fa-gear','fas fa-keyboard'],devices:['fas fa-mobile-alt','fas fa-tablet-alt','fas fa-laptop','fas fa-desktop','fas fa-hdd','fas fa-microchip','fas fa-sd-card','fas fa-sim-card','fas fa-plug','fas fa-battery-full','fas fa-wifi','fas fa-ethernet','fas fa-memory','fas fa-headphones','fas fa-mouse','fas fa-tv','fas fa-power-off','fas fa-camera','fas fa-gamepad','fas fa-usb'],design:['fas fa-paint-brush','fas fa-palette','fas fa-pencil-alt','fas fa-pen','fas fa-pen-fancy','fas fa-highlighter','fas fa-marker','fas fa-vector-square','fas fa-eye-dropper','fas fa-ruler-combined','fas fa-layer-group','fas fa-eraser','fas fa-th-large','fas fa-th-list','fas fa-archive','fas fa-swatchbook','fas fa-draw-polygon','fas fa-crop','fas fa-crop-alt','fas fa-fill-drip'],files:['fas fa-folder','fas fa-folder-open','fas fa-folder-plus','fas fa-file','fas fa-file-alt','fas fa-file-invoice','fas fa-file-code','fas fa-file-image','fas fa-file-pdf','fas fa-copy','fas fa-paste','fas fa-save','fas fa-download','fas fa-upload','fas fa-print','fas fa-file-excel','fas fa-file-word','fas fa-file-powerpoint','fas fa-file-archive','fas fa-file-video'],users:['fas fa-user','fas fa-users','fas fa-user-tie','fas fa-user-cog','fas fa-user-circle','fas fa-user-friends','fas fa-user-plus','fas fa-user-check','fas fa-user-shield','fas fa-user-graduate','fas fa-phone','fas fa-envelope','fas fa-comment','fas fa-comment-dots','fas fa-bell','fas fa-id-card','fas fa-id-badge','fas fa-address-card','fas fa-people-arrows','fas fa-person'],alert:['fas fa-bell','fas fa-bell-slash','fas fa-exclamation-triangle','fas fa-exclamation-circle','fas fa-radiation-alt','fas fa-skull-crossbones','fas fa-biohazard','fas fa-fire','fas fa-fire-extinguisher','fas fa-virus','fas fa-virus-slash','fas fa-ban','fas fa-circle-info','fas fa-circle-question','fas fa-circle-check','fas fa-circle-xmark','fas fa-triangle-exclamation','fas fa-circle-exclamation','fas fa-shield-haltered','fas fa-scale-balanced'],business:['fas fa-briefcase','fas fa-building','fas fa-landmark','fas fa-coins','fas fa-handshake','fas fa-file-invoice-dollar','fas fa-receipt','fas fa-balance-scale','fas fa-sack-dollar','fas fa-calculator','fas fa-cash-register','fas fa-store','fas fa-shop','fas fa-industry','fas fa-city','fas fa-sitemap','fas fa-file-contract','fas fa-percent','fas fa-piggy-bank','fas fa-chart-pie'],charts:['fas fa-chart-line','fas fa-chart-bar','fas fa-chart-pie','fas fa-chart-area','fas fa-diagram-project','fas fa-table','fas fa-chart-column','fas fa-chart-gantt','fas fa-square-poll-vertical','fas fa-square-poll-horizontal','fas fa-ranking-star','fas fa-sliders','fas fa-gauge','fas fa-gauge-high','fas fa-gauge-simple-high','fas fa-timeline','fas fa-chart-simple','fas fa-calculator','fas fa-percent','fas fa-scroll'],communication:['fas fa-comments','fas fa-envelope','fas fa-envelope-open-text','fas fa-phone','fas fa-paper-plane','fas fa-inbox','fas fa-address-book','fas fa-at','fas fa-voicemail','fas fa-phone-volume','fas fa-microphone','fas fa-microphone-slash','fas fa-video','fas fa-video-slash','fas fa-message','fas fa-share-nodes','fas fa-bullhorn','fas fa-circle-nodes','fas fa-fax','fas fa-comment-sms'],editing:['fas fa-edit','fas fa-pen-to-square','fas fa-pencil','fas fa-eraser','fas fa-highlighter','fas fa-clipboard','fas fa-clipboard-list','fas fa-signature','fas fa-scissors','fas fa-paste','fas fa-trash-can','fas fa-trash','fas fa-rotate-left','fas fa-rotate-right','fas fa-check','fas fa-xmark','fas fa-plus','fas fa-minus','fas fa-bold','fas fa-italic'],logistics:['fas fa-truck','fas fa-truck-fast','fas fa-box','fas fa-boxes-stacked','fas fa-warehouse','fas fa-pallet','fas fa-barcode','fas fa-tasks','fas fa-box-open','fas fa-box-archive','fas fa-clipboard-check','fas fa-dolly','fas fa-cart-flatbed','fas fa-gears','fas fa-arrows-spin','fas fa-weight-scale','fas fa-ruler','fas fa-industry','fas fa-truck-ramp-box','fas fa-tag'],maps:['fas fa-map','fas fa-location-dot','fas fa-map-pin','fas fa-compass','fas fa-globe','fas fa-globe-americas','fas fa-road','fas fa-route','fas fa-map-marked-alt','fas fa-location-arrow','fas fa-location-crosshairs','fas fa-mountain','fas fa-tree','fas fa-flag','fas fa-flag-checkered','fas fa-signs-post','fas fa-satellite','fas fa-satellite-dish','fas fa-building-columns','fas fa-monument']};

function _isGrindx(){return typeof window!=='undefined'&&window.grindx&&window.grindx.session;}
var _apiBase=(function(){var h=window.location.hostname,p=window.location.port;if(p==='7080')return'http://'+h+':7000/v1/pop-modelos';if(window.GRINDX_CONFIG&&window.GRINDX_CONFIG.API_BASE_URL)return window.GRINDX_CONFIG.API_BASE_URL+'/pop-modelos';return'/v1/pop-modelos';})();
var API_BASE=_apiBase;

async function apiFetch(url,options){
 options=options||{};const headers={'Content-Type':'application/json',...(options.headers||{})};
 if(_isGrindx()){var tk=window.grindx.session.getToken();if(tk)headers['Authorization']='Bearer '+tk;}
 /* Standalone: sem credencial — a API do modulo nao autentica fora do GrindX. */
 var r=await fetch(url,Object.assign({},options,{headers:headers}));if(!r.ok){var e={detail:'HTTP '+r.status};try{e=await r.json()}catch(ex){}throw new Error(e.detail||'Erro');}
 return r.status!==204?r.json():null;
}
var api={listar:function(){return apiFetch(API_BASE+'?page_size=100')},criar:function(d){return apiFetch(API_BASE,{method:'POST',body:JSON.stringify(d)})},atualizar:function(i,d){return apiFetch(API_BASE+'/'+i,{method:'PUT',body:JSON.stringify(d)})},excluir:function(i){return apiFetch(API_BASE+'/'+i,{method:'DELETE'})}};

function showToast(m,t){t=t||'success';var c=document.getElementById('toast-container'),to=document.createElement('div');to.className='toast toast-'+t;to.textContent=m;c.appendChild(to);setTimeout(function(){if(to.parentNode)to.remove()},3000);}
function setBadgeVersao(){var el=document.getElementById('viz-version');if(!el)return;var v=window.{module_upper}_VERSION;if(!v){el.style.display='none';return;}el.textContent='v'+v;el.setAttribute('aria-label','Versao do modulo v'+v);}

class {entity_name}Controller {
    constructor() {
        this.modelos = [];
        this.editingId = null;
        this.search = '';
        this.modalOpen = false;
        this.iconPickerOpen = false;
        this.saving = false;
        this.modalTitle = 'Novo {entity_name}';
        this.form = this._defaultForm();
    }

    _defaultForm() {
        return {
            codigo: '', prefixo: '', nome: '', icone: 'fas fa-file-alt', descricao: '',
            secoes: [{ num: 1, value: '' }, { num: 2, value: '' }, { num: 3, value: '' }],
        };
    }

    async init() {
        setBadgeVersao();
        await this.load();
    }

    // Getters — lógica de template fica no controller (build CSP)
    get iconGroups() {
        return Object.keys(ICON_CATEGORIES).map(function (c) { return { cat: c, icons: ICON_CATEGORIES[c] }; });
    }

    get filtered() {
        var t = (this.search || '').toLowerCase();
        if (!t) return this.modelos;
        return this.modelos.filter(function (m) {
            return (m.codigo && m.codigo.toLowerCase().indexOf(t) >= 0)
                || (m.nome && m.nome.toLowerCase().indexOf(t) >= 0)
                || (m.prefixo && m.prefixo.toLowerCase().indexOf(t) >= 0);
        });
    }

    openModal(m) {
        this.editingId = m ? m.id : null;
        this.modalTitle = m ? 'Editar {entity_name}' : 'Novo {entity_name}';
        this.form = this._defaultForm();
        if (m) {
            this.form.codigo = m.codigo || '';
            this.form.prefixo = m.prefixo || '';
            this.form.nome = m.nome || '';
            this.form.icone = m.icone || 'fas fa-file-alt';
            this.form.descricao = m.descricao || '';
            for (var i = 1; i <= 15; i++) {
                var k = 'sec_name_' + (i < 10 ? '0' : '') + i;
                if (m[k]) {
                    if (this.form.secoes.length < i) this.addSecao();
                    this.form.secoes[i - 1] = { num: i, value: m[k] };
                }
            }
        }
        this.iconPickerOpen = false;
        this.modalOpen = true;
    }

    closeModal() {
        this.modalOpen = false;
        this.editingId = null;
    }

    addSecao() {
        var cnt = this.form.secoes.length;
        if (cnt < 15) this.form.secoes.push({ num: cnt + 1, value: '' });
    }

    clearSecao(i) {
        this.form.secoes[i].value = '';
    }

    pickIcon(icon) {
        this.form.icone = icon;
        this.iconPickerOpen = false;
    }

    collectData() {
        var f = this.form;
        var d = {
            codigo: (f.codigo || '').trim().toUpperCase(),
            prefixo: (f.prefixo || '').trim(),
            nome: (f.nome || '').trim(),
            icone: (f.icone || '').trim() || 'fas fa-file-alt',
            descricao: (f.descricao || '').trim(),
            objetivo: 'Objetivo',
            escopo: 'Escopo',
        };
        f.secoes.forEach(function (s) {
            var v = (s.value || '').trim();
            if (v) d['sec_name_' + (s.num < 10 ? '0' : '') + s.num] = v;
        });
        return d;
    }

    validateForm(d) {
        var req = ['codigo', 'prefixo', 'nome', 'icone', 'descricao'];
        var lb = { codigo: 'Codigo', prefixo: 'Prefixo', nome: 'Nome', icone: 'Icone', descricao: 'Descricao' };
        for (var i = 0; i < req.length; i++) {
            if (!d[req[i]]) { showToast('Campo obrigatorio: ' + (lb[req[i]] || req[i]), 'error'); return false; }
        }
        var existing = this.modelos.find(function (m) { return m.codigo === d.codigo && m.id !== this.editingId; }.bind(this));
        if (existing) { showToast('Codigo "' + d.codigo + '" ja existe', 'error'); return false; }
        return true;
    }

    async handleSubmit() {
        var d = this.collectData();
        if (!this.validateForm(d)) return;
        this.saving = true;
        try {
            if (this.editingId) { await api.atualizar(this.editingId, d); showToast('Atualizado'); }
            else { await api.criar(d); showToast('Criado'); }
            this.closeModal();
            await this.load();
        } catch (err) { showToast(err.message, 'error'); }
        finally { this.saving = false; }
    }

    handleDelete(id) {
        if (!confirm('Excluir?')) return;
        var self = this;
        api.excluir(id).then(function () { showToast('Excluido'); self.load(); }).catch(function (err) { showToast(err.message, 'error'); });
    }

    async load() {
        try {
            var r = await api.listar();
            this.modelos = r.items || r;
        } catch (err) { showToast('Erro: ' + err.message, 'error'); }
    }
}

document.addEventListener('alpine:init', function () {
    Alpine.data('x{entity_name}', function () { return new {entity_name}Controller(); });
});
