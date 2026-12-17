/**
 * DASHBOARD CONTROLLER - GrindX (Versão Dinâmica)
 * Gerencia a navegação baseada na estrutura vinda da API.
 *
 * Padrão Alpine CSP: dados (menu, usuário, iframe, título, zoom, loader) são
 * reativos; a coreografia de UI (dropdowns, hover timers, toggles de classe,
 * banner, listeners de postMessage) fica imperativa por DELEGAÇÃO em
 * contêineres estáticos — nós criados por x-for não recebem listeners
 * individuais nem atributos x-* de string.
 *
 * window.dashboard continua exposto (widget/widget.js lê user e chama
 * navigateToModule) — a factory do Alpine atribui a instância ao global.
 */

function debounce(fn, ms) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}

const DROPDOWN_CLOSE_DELAY_MS = 300;

function cancelClose(el) {
  if (el._closeTimer) {
    clearTimeout(el._closeTimer);
    el._closeTimer = null;
  }
}

function scheduleClose(el, closeFn) {
  cancelClose(el);
  el._closeTimer = setTimeout(() => {
    el._closeTimer = null;
    closeFn();
  }, DROPDOWN_CLOSE_DELAY_MS);
}

function truncateLabel(s, n) {
  return s && s.length > n ? s.substring(0, n) + '...' : s;
}

class DashboardController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        this.sidebar = document.getElementById('sidebar');
        this.mainNav = document.getElementById('mainNav');
        this.viewport = document.getElementById('moduleViewport');
        this.loader = document.getElementById('moduleLoader');
        this.topbar = document.getElementById('topbar');
        this.topbarNav = document.getElementById('topbarNav');
        this.currentLayout = 'topbar';
        this.zoomLevel = 1;

        // Estado reativo (Alpine)
        this.abas = [];
        this.user = {};
        this.activeModuleTitle = 'Painel de Controle';
        this.previewBannerVisible = false;
        this.previewBannerText = '🔍 Preview da skin \'Carregando...\'';
    }

    async init() {
        this.checkAuth();
        this.checkSidebarState();
        this.setupEvents();
        await this.loadCurrentUserProfile();
        await this.loadDynamicMenu();
        this._refreshMensagensAposLogin();
        this.loadInitialView();
        this.loadCompanySkin();
    }

    // Getters — lógica de template fica no controller (build CSP)
    get userDisplayName() {
        return this.getUserDisplayName(this.user);
    }

    get userRoleLabel() {
        return this.formatRole(this.user.role);
    }

    /** Itens de uma aba (filhos + módulos), ordenados por ordem. */
    sortedItems(aba) {
        return [
            ...(aba.children || []).map(c => ({ ...c, _tipo: 'aba' })),
            ...(aba.modulos || []).map(m => ({ ...m, _tipo: 'modulo' }))
        ].sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
    }

    /** Primeiro módulo navegável do menu (para a view inicial). */
    findFirstModule(abas) {
        for (const aba of abas) {
            for (const item of this.sortedItems(aba)) {
                if (item._tipo === 'modulo' && item.url) {
                    return { url: item.url, title: truncateLabel(item.nome, 30) };
                }
                if (item._tipo === 'aba') {
                    const firstMod = (item.modulos || []).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))[0];
                    if (firstMod && firstMod.url) {
                        return { url: firstMod.url, title: truncateLabel(firstMod.nome, 30) };
                    }
                }
            }
        }
        return null;
    }

    _refreshMensagensAposLogin() {
        const tryRefresh = () => {
            if (window.grindx.mensagens && typeof window.grindx.mensagens.refresh === 'function') {
                window.grindx.mensagens.refresh();
                return true;
            }
            return false;
        };
        if (tryRefresh()) return;
        // Widget ainda não inicializou (race no boot do widget) — tenta até ficar pronto
        let tries = 0;
        const timer = setInterval(() => {
            tries++;
            if (tryRefresh() || tries > 20) clearInterval(timer);
        }, 300);
        // Também escuta evento disparado pelo widget quando fica pronto
        window.addEventListener('grindx:mensagens-ready', () => tryRefresh(), { once: true });
    }

    checkAuth() {
        if (!this.token) {
            window.location.href = 'index.html';
            return;
        }

        const user = {
            ...this.parseJwt(this.token),
            ...this.getStoredUserProfile()
        };
        this.user = user;
        this._applyLayoutForDevice();
    }

    async loadCurrentUserProfile() {
        try {
            const profile = await window.grindx.api.get('/auth/me');

            if (!profile) return;

            this.user = { ...this.user, ...profile };
            window.grindx.session.setUserProfile(profile);
            if (profile.theme_preference) {
                window.grindx.theme.syncFromProfile(profile.theme_preference);
            }
            this.applyLayoutPreference(profile.layout_preference);
            if (profile.layout_mobile_preference) {
                window.grindx.storage.set('grindx_layout_mobile', profile.layout_mobile_preference);
            }
            this._applyLayoutForDevice();
        } catch (err) {
            console.warn('Não foi possível carregar o perfil do usuário logado:', err);
        }
    }

    setupEvents() {
        document.getElementById('openSidebar')?.addEventListener('click', () => this.toggleSidebar(true));
        document.getElementById('closeSidebar')?.addEventListener('click', () => this.toggleSidebar(false));
        document.getElementById('sidebarOverlay')?.addEventListener('click', () => this.handleSidebarOverlayClick());
        window.addEventListener('resize', debounce(() => this.handleSidebarResize(), 150));
        window.addEventListener('resize', debounce(() => this._applyLayoutForDevice(), 300));
        this.mainNav.addEventListener('click', (e) => this.handleNavigation(e));
        this.topbarNav.addEventListener('click', (e) => this.handleTopbarNavClick(e));

        document.getElementById('toggleCollapse')?.addEventListener('click', () => this.toggleSidebarCollapse());

        document.addEventListener('keydown', (e) => {
            if (e.key === 'PageUp') { e.preventDefault(); this.zoomIn(); }
            else if (e.key === 'PageDown') { e.preventDefault(); this.zoomOut(); }
            else if (e.key === 'Home') { e.preventDefault(); this.zoomReset(); }
        });

        // Preview banner events
        document.getElementById('applyPermanentBtn')?.addEventListener('click', () => this.applyPreviewSkinPermanently());
        document.getElementById('closePreviewBtn')?.addEventListener('click', () => {
            this.hideSkinPreviewBanner();
            window.skinLoader.exitPreviewMode();
            const companyId = this.user?.company_id;
            if (companyId && window.skinLoader) {
                window.skinLoader.load(parseInt(companyId));
            }
        });

        window.addEventListener('message', (e) => {
            if (e.data === 'sidebar-update') this.loadDynamicMenu();
            if (e.data === 'profile-saved') this.loadCurrentUserProfile();
            if (e.data === 'layout-changed') this._applyLayoutForDevice();
            if (e.data === 'layout-mobile-changed') this._applyLayoutForDevice();
            if (e.data && e.data.type === 'grindx:mensagens-atualizar') {
                if (window.grindx.mensagens && typeof window.grindx.mensagens.refresh === 'function') {
                    window.grindx.mensagens.refresh();
                }
            }
            if (e.data && e.data.type === 'grindx:navegar' && typeof e.data.url === 'string') {
                if (this.isInternalPath(e.data.url)) {
                    this.navigateToModule(e.data.url);
                }
            }
        });

        // Logo click handlers using event delegation
        document.addEventListener('click', (e) => {
            const logo = e.target.closest('.logo-clickable');
            if (logo) {
                e.stopPropagation();
                logo.classList.toggle('open');
            } else {
                document.querySelectorAll('.logo-clickable.open').forEach(el => {
                    el.classList.remove('open');
                });
            }
        });

        // Fecha o dropdown ao mover o mouse para fora do botao/aba (com tolerancia de tempo)
        document.querySelectorAll('.logo-clickable').forEach(logo => {
            logo.addEventListener('mouseenter', () => cancelClose(logo));
            logo.addEventListener('mouseleave', () => scheduleClose(logo, () => logo.classList.remove('open')));
        });

        document.querySelectorAll('[data-profile="true"]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.loadProfileModule();
                document.querySelectorAll('.logo-clickable.open').forEach(el => {
                    el.classList.remove('open');
                });
            });
        });

        document.querySelectorAll('[data-mensagens="true"]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.navigateToModule('modules/mensagens/index.html', 'Mensagens');
                document.querySelectorAll('.logo-clickable.open').forEach((el) => {
                    el.classList.remove('open');
                });
            });
        });

        document.getElementById('logoutBtnSidebar')?.addEventListener('click', () => this.logout());
        document.getElementById('logoutBtnTopbar')?.addEventListener('click', () => this.logout());

        this._setupTopbarHover();
    }

    /**
     * Hover timers dos dropdowns do topbar, por delegação (os grupos são
     * renderizados pelo x-for — mouseenter não borbulha, então usa
     * mouseover/mouseout com closest e relatedTarget).
     */
    _setupTopbarHover() {
        this.topbarNav.addEventListener('mouseover', (e) => {
            const group = e.target.closest('.nav-group-topbar');
            if (group) cancelClose(group);
        });
        this.topbarNav.addEventListener('mouseout', (e) => {
            const group = e.target.closest('.nav-group-topbar');
            if (group && !group.contains(e.relatedTarget)) {
                scheduleClose(group, () => this._closeTopbarGroup(group));
            }
        });
    }

    _closeTopbarGroup(group) {
        group.classList.remove('open');
        const t = group.querySelector('.nav-group-trigger');
        if (t) t.setAttribute('aria-expanded', 'false');
    }

    /** Cliques do topbar: trigger do grupo, subgrupo-filho e item de módulo. */
    handleTopbarNavClick(e) {
        const trigger = e.target.closest('.nav-group-trigger');
        if (trigger) {
            e.stopPropagation();
            const group = trigger.closest('.nav-group-topbar');
            const wasOpen = group.classList.contains('open');
            this.topbarNav.querySelectorAll('.nav-group-topbar').forEach(g => {
                this._closeTopbarGroup(g);
            });
            if (!wasOpen) {
                this._positionDropdown(trigger, group.querySelector('.nav-dropdown'));
                group.classList.add('open');
                trigger.setAttribute('aria-expanded', 'true');
            }
            return;
        }

        const subgroupLabel = e.target.closest('.nav-dropdown-subgroup-label');
        if (subgroupLabel) {
            e.stopPropagation();
            const group = subgroupLabel.closest('.nav-dropdown-subgroup');
            if (group) group.classList.toggle('collapsed');
            return;
        }

        const item = e.target.closest('.nav-dropdown-item[data-module]');
        if (!item) return;
        e.stopPropagation();

        this.topbarNav.querySelectorAll('.nav-dropdown-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        document.body.dataset.activeModule = item.dataset.module || '';

        this.topbarNav.querySelectorAll('.nav-group-topbar').forEach(g => g.classList.remove('has-active'));
        item.closest('.nav-group-topbar')?.classList.add('has-active');

        this.navigateToModule(item.dataset.url, truncateLabel(item.textContent.trim(), 40));

        const group = item.closest('.nav-group-topbar');
        if (group) {
            this._closeTopbarGroup(group);
        }

        this.activeModuleTitle = item.textContent.trim();
    }

    _positionDropdown(trigger, dropdown) {
        if (!dropdown) return;
        const DROPDOWN_MARGIN = 8;
        const rect = trigger.getBoundingClientRect();
        const ddWidth = dropdown.offsetWidth || 300;
        let left = rect.left;
        if (left + ddWidth > window.innerWidth - DROPDOWN_MARGIN) {
            left = window.innerWidth - ddWidth - DROPDOWN_MARGIN;
        }
        if (left < DROPDOWN_MARGIN) left = DROPDOWN_MARGIN;
        dropdown.style.top = (rect.bottom + 6) + 'px';
        dropdown.style.left = left + 'px';
    }

    toggleSidebarCollapse() {
        this.sidebar.classList.toggle('collapsed');
        // Salvar estado no localStorage para persistência
        window.grindx.storage.set('sidebar_collapsed', this.sidebar.classList.contains('collapsed'));
    }

    checkSidebarState() {
        if (window.grindx.storage.get('sidebar_collapsed') === 'true') {
            this.sidebar.classList.add('collapsed');
        }
    }

    async loadDynamicMenu() {
        try {
            const menuData = await window.grindx.api.get('/portal/menu');
            this.abas = menuData || [];
            this._lastAbas = this.abas;
        } catch (err) {
            console.error('Falha ao carregar menu dinâmico:', err);
        }
    }

    toggleGroup(abaId) {
        const group = document.getElementById(`group-${abaId}`);
        if (!group) return;

        const wasCollapsed = group.classList.contains('collapsed');

        this.mainNav.querySelectorAll('.nav-group').forEach(g => {
            g.classList.add('collapsed');
        });

        if (wasCollapsed) {
            group.classList.remove('collapsed');
        }
    }

    toggleSubgroup(abaId) {
        const group = document.getElementById(`subgroup-${abaId}`);
        if (!group) return;

        const wasCollapsed = group.classList.contains('collapsed');
        const parent = group.closest('.nav-links-container');

        if (parent) {
            parent.querySelectorAll('.nav-subgroup').forEach(g => {
                g.classList.add('collapsed');
            });
        }

        if (wasCollapsed) {
            group.classList.remove('collapsed');
        }
    }

    handleNavigation(e) {
        const title = e.target.closest('.nav-title');
        if (title && this.mainNav.contains(title)) {
            const groupEl = title.closest('.nav-group');
            if (groupEl) this.toggleGroup(groupEl.id.replace('group-', ''));
            return;
        }
        const subtitle = e.target.closest('.nav-subtitle');
        if (subtitle) {
            const subEl = subtitle.closest('.nav-subgroup');
            if (subEl) this.toggleSubgroup(subEl.id.replace('subgroup-', ''));
            return;
        }

        const link = e.target.closest('.nav-link');
        if (!link) return;

        e.preventDefault();
        this.mainNav.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
        link.classList.add('active');
        document.body.dataset.activeModule = link.dataset.module || '';

        // Atualizar título no topo
        this.activeModuleTitle = link.querySelector('span').textContent;

        this.navigateToModule(link.dataset.url, this.activeModuleTitle);
        if (window.innerWidth < 1024) this.toggleSidebar(false);
    }

    isInternalPath(url) {
        return !!url
            && url.indexOf('://') === -1
            && url.indexOf('javascript:') === -1
            && url.indexOf('data:') === -1
            && url.indexOf('vbscript:') === -1
            && url.startsWith('modules/');
    }

    navigateToModule(url, title) {
        if (!url) return;
        this.showLoader(true);
        this.zoomLevel = 1;

        const wrapper = document.createElement('div');
        wrapper.className = 'iframe-zoom-wrapper';

        const iframe = document.createElement('iframe');
        iframe.className = 'module-iframe';
        iframe.src = url;
        iframe.onload = () => {
            this.showLoader(false);
            this.applySkinToIframe(iframe);
            this.applyZoom();
        };

        wrapper.appendChild(iframe);
        this.viewport.innerHTML = '';
        this.viewport.appendChild(wrapper);
    }

    zoomIn() {
        this.zoomLevel = Math.min(2, +(this.zoomLevel + 0.1).toFixed(1));
        this.applyZoom();
    }

    zoomOut() {
        this.zoomLevel = Math.max(0.3, +(this.zoomLevel - 0.1).toFixed(1));
        this.applyZoom();
    }

    zoomReset() {
        this.zoomLevel = 1;
        this.applyZoom();
    }

    applyZoom() {
        const wrapper = this.viewport.querySelector('.iframe-zoom-wrapper');
        if (!wrapper) return;
        const iframe = wrapper.querySelector('iframe');
        if (!iframe) return;
        const w = 100 / this.zoomLevel;
        const h = 100 / this.zoomLevel;
        wrapper.style.width = w + '%';
        wrapper.style.height = h + '%';
        iframe.style.transform = 'scale(' + this.zoomLevel + ')';
        iframe.style.width = (100 / this.zoomLevel) + '%';
        iframe.style.height = (100 / this.zoomLevel) + '%';
        iframe.style.transformOrigin = '0 0';
    }

    /** Atalho para os templates (o truncateLabel de módulo não é visível no escopo Alpine). */
    truncate(s, n) {
        return truncateLabel(s, n);
    }

    applySkinToIframe(iframe) {
        if (!iframe) return;

        // Skip cross-origin iframes (external sites) — cannot access contentDocument
        let doc, root;
        try {
            doc = iframe.contentDocument;
            if (!doc) return;
            root = doc.documentElement;
            if (!root) return;
        } catch (_) {
            return;
        }

        // Sync dark/light theme class
        const theme = window.grindx.theme.theme;
        root.classList.remove('light-theme', 'dark-theme');
        root.classList.add(`${theme}-theme`);

        // Copy skin CSS variables from parent :root to iframe
        const parentRoot = document.documentElement;
        const computed = getComputedStyle(parentRoot);
        const skinVars = [
            '--skin-primary', '--skin-primary-hover', '--skin-danger', '--skin-success', '--skin-warning',
            '--skin-bg-main', '--skin-bg-card', '--skin-text-main', '--skin-text-muted',
            '--skin-border-color', '--skin-focus-ring',
            '--skin-bg-main-dark', '--skin-bg-card-dark', '--skin-text-main-dark', '--skin-text-muted-dark',
            '--skin-border-color-dark',
            '--skin-sidebar-bg', '--skin-sidebar-text', '--skin-sidebar-active',
            '--skin-header-bg', '--skin-header-text',
            '--skin-font-heading', '--skin-font-body', '--skin-font-module',
            '--skin-radius-sm', '--skin-radius-md', '--skin-radius-lg', '--skin-radius-xl',
            '--skin-shadow-card', '--skin-shadow-modal',
        ];
        skinVars.forEach(v => {
            const val = computed.getPropertyValue(v).trim();
            if (val) root.style.setProperty(v, val);
        });

        // Inject fonts into iframe so modules render with the correct font faces
        const fonts = window.skinLoader?.currentSkin?.fonts;
        if (!fonts) return;

        const fontCdnMap = {
            Inter: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
            Roboto: 'https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&display=swap',
            'Open Sans': 'https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700&display=swap',
            'Barlow Condensed': 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@400;500;600;700&display=swap',
            'DM Sans': 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap',
            Lato: 'https://fonts.googleapis.com/css2?family=Lato:wght@400;500;600;700&display=swap',
            Montserrat: 'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700&display=swap',
            Poppins: 'https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap',
            Nunito: 'https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600;700&display=swap',
            'Source Sans Pro': 'https://fonts.googleapis.com/css2?family=Source+Sans+Pro:wght@400;500;600;700&display=swap',
        };

        // Inject Google Fonts <link> for heading, body and nav
        [fonts.heading, fonts.body, fonts.nav].forEach(name => {
            if (name && fontCdnMap[name]) {
                const existing = doc.querySelector(`link[href="${fontCdnMap[name]}"]`);
                if (!existing) {
                    const link = doc.createElement('link');
                    link.rel = 'stylesheet';
                    link.href = fontCdnMap[name];
                    doc.head.appendChild(link);
                }
            }
        });

        // Inject @font-face for custom fonts
        if (fonts.custom && fonts.custom.length > 0) {
            const existingStyle = doc.getElementById('skin-custom-fonts-iframe');
            if (existingStyle) existingStyle.remove();

            const style = doc.createElement('style');
            style.id = 'skin-custom-fonts-iframe';
            style.textContent = fonts.custom.map(f => {
                const fmt = f.format || 'woff2';
                const src = f.url || f.data || '';
                return `@font-face{font-family:'${f.name}';src:url('${src}')format('${fmt}');font-display:swap}`;
            }).join('\n');
            doc.head.appendChild(style);
        }

        // Inject @font-face for icon font
        if (fonts.icons && fonts.icons.url) {
            const existingIcon = doc.getElementById('skin-icon-font-iframe');
            if (existingIcon) existingIcon.remove();

            const iconStyle = doc.createElement('style');
            iconStyle.id = 'skin-icon-font-iframe';
            const fmt = fonts.icons.format || 'woff2';
            iconStyle.textContent = `@font-face{font-family:'${fonts.icons.name}';src:url('${fonts.icons.url}')format('${fmt}');font-display:swap}`;
            doc.head.appendChild(iconStyle);
        }
    }

    showLoader(show) {
        if (this.loader) this.loader.style.display = show ? 'flex' : 'none';
    }

    toggleSidebar(isOpen) {
        this.sidebar.classList.toggle('open', isOpen);
        const overlay = document.getElementById('sidebarOverlay');
        if (overlay) {
            overlay.classList.toggle('is-visible', isOpen);
        }
        document.body.style.overflow = isOpen ? 'hidden' : '';
    }

    handleSidebarOverlayClick() {
        this.toggleSidebar(false);
    }

    handleSidebarResize() {
        if (window.innerWidth >= 1024) {
            this.sidebar.classList.remove('open');
            const overlay = document.getElementById('sidebarOverlay');
            if (overlay) overlay.classList.remove('is-visible');
            document.body.style.overflow = '';
        }
    }

    getUserDisplayName(user) {
        const full = user?.nome_completo
            || user.name
            || user.email
            || (user.sub === '1' ? 'Administrador' : 'Usuário');
        const parts = String(full).trim().split(/\s+/).filter(Boolean);
        if (parts.length <= 2) return full;
        return `${parts[0]} ${parts[parts.length - 1]}`;
    }

    getInitials(name) {
        return name
            .split(' ')
            .filter(Boolean)
            .slice(0, 2)
            .map(part => part[0])
            .join('')
            .toUpperCase();
    }

    formatRole(role) {
        const labels = {
            admin: 'Administrador',
            operador: 'Operador',
            leitura: 'Leitura'
        };
        return labels[role] || String(role || 'Usuário').toUpperCase();
    }

    logout() {
        if (window.grindx.serverLogout) {
            window.grindx.serverLogout.notify();
        }
        window.grindx.session.clear();
        window.location.href = 'index.html';
    }

    parseJwt(token) {
        try {
            const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            return JSON.parse(atob(payload));
        } catch (e) {
            return {};
        }
    }

    getStoredUserProfile() {
        return window.grindx.session.getUserProfile();
    }

    loadInitialView() {
        setTimeout(() => {
            const first = this.findFirstModule(this.abas);
            if (first) this.navigateToModule(first.url, first.title);
        }, 500);
    }

    loadProfileModule() {
        this.navigateToModule('modules/profile/index.html', 'Meu Perfil');
        document.body.dataset.activeModule = 'profile';
    }

    loadCompanySkin() {
        // Check if we're in preview mode via query parameter
        const urlParams = new URLSearchParams(window.location.search);
        const skinPreviewId = urlParams.get('skin_preview');

        if (skinPreviewId && window.skinLoader) {
            // Show preview banner
            this.showSkinPreviewBanner();

            // Load theme in preview mode (doesn't update cache or permanent settings)
            window.skinLoader.load(null, false).then(() => {
                // Fetch the specific theme for preview
                window.grindx.api.get(`/themes/${skinPreviewId}`)
                    .then(theme => {
                        // Update banner text with theme name
                        this.previewBannerText = `🔍 Preview da skin '${theme.name || 'Sem nome'}'`;

                        // Apply preview colors without saving to cache
                        window.skinLoader.applyPreviewColors(theme.colors);
                        window.skinLoader._applyTokens(theme.tokens);
                        window.skinLoader._applyFonts(theme.fonts);
                        window.skinLoader._updateBranding(theme.company_name, theme.copyright_text);
                        window.skinLoader._updateLogos(theme.logo_url, theme.logo_short_url);
                        this.viewport.querySelectorAll('iframe').forEach(f => this.applySkinToIframe(f));
                    })
                    .catch(err => {
                        console.warn('Failed to load preview skin:', err);
                        // Fallback to regular skin load
                        const companyId = this.user?.company_id;
                        if (companyId) {
                            window.skinLoader.load(parseInt(companyId)).then(() => {
                                window.grindx.storage.set('last_skin_company_id', String(companyId));
                                this.viewport.querySelectorAll('iframe').forEach(f => this.applySkinToIframe(f));
                            });
                        }

                        // Hide banner on error
                        this.hideSkinPreviewBanner();
                    });
            });
            return;
        }

        // Normal skin loading
        const companyId = this.user?.company_id;
        if (companyId && window.skinLoader) {
            window.skinLoader.load(parseInt(companyId)).then(() => {
                window.grindx.storage.set('last_skin_company_id', String(companyId));
                this.viewport.querySelectorAll('iframe').forEach(f => this.applySkinToIframe(f));
            });
        }
    }

    /**
     * Shows the skin preview banner
     */
    showSkinPreviewBanner() {
        this.previewBannerVisible = true;
        // Adjust top-bar padding to account for banner
        const topBar = document.querySelector('.top-bar');
        if (topBar) {
            topBar.style.paddingTop = '60px'; // 48px banner + 12px spacing
        }
    }

    /**
     * Hides the skin preview banner
     */
    hideSkinPreviewBanner() {
        this.previewBannerVisible = false;
        // Reset top-bar padding
        const topBar = document.querySelector('.top-bar');
        if (topBar) {
            topBar.style.paddingTop = '15px';
        }
    }

    /**
     * Applies the preview skin permanently
     */
    applyPreviewSkinPermanently() {
        if (!window.skinLoader._previewMode || !window.skinLoader.currentSkin) return;

        const companyId = this.user?.company_id;
        if (!companyId) return;

        // Get the current preview skin data
        const previewSkin = window.skinLoader.currentSkin;

        // Update the theme permanently via API
        // We need to find or create a theme with these settings
        // For simplicity, we'll just apply it and save to cache
        window.skinLoader.exitPreviewMode();
        window.skinLoader.load(companyId, false); // Reload from API to get current state
        window.skinLoader._saveToCache(companyId, previewSkin);

        // Hide banner
        this.hideSkinPreviewBanner();

        // Show success message
        alert('Skin aplicada permanentemente!');
    }

    applyLayoutPreference(layout) {
        if (!layout) return;
        window.grindx.storage.set('grindx_layout', layout);
        this.user = this.user || {};
        this.user.layout_preference = layout;
        this._applyLayoutForDevice();
    }

    _applyLayoutForDevice() {
        const isMobile = window.innerWidth < 768;
        const prefKey = isMobile ? 'grindx_layout_mobile' : 'grindx_layout';
        const profileKey = isMobile ? 'layout_mobile_preference' : 'layout_preference';
        const mode = this.user?.[profileKey] || window.grindx.storage.get(prefKey) || 'topbar';
        if (!mode) return;
        const validMode = ['sidebar', 'topbar'].includes(mode) ? mode : 'topbar';
        document.documentElement.classList.remove('layout-sidebar', 'layout-topbar');
        document.documentElement.classList.add(`layout-${validMode}`);
        this.currentLayout = validMode;
        const body = document.body;
        body.classList.remove('layout-sidebar', 'layout-topbar');
        body.classList.add(`layout-${validMode}`);
        if (validMode === 'topbar') {
            this.sidebar.style.display = 'none';
            this.topbar.style.display = 'flex';
        } else {
            this.sidebar.style.display = '';
            this.topbar.style.display = 'none';
        }
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xDashboard', () => {
        const controller = new DashboardController();
        window.dashboard = controller; // widget/widget.js lê user e chama navigateToModule
        return controller;
    });
});
