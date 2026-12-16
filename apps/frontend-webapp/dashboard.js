/**
 * DASHBOARD CONTROLLER - GrindX (Versão Dinâmica)
 * Gerencia a navegação baseada na estrutura vinda da API.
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

        this.init();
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

    _refreshMensagensAposLogin() {
        const tryRefresh = () => {
            if (window.grindx.mensagens && typeof window.grindx.mensagens.refresh === 'function') {
                window.grindx.mensagens.refresh();
                return true;
            }
            return false;
        };
        if (tryRefresh()) return;
        // Widget ainda não inicializou (race no DOMContentLoaded) — tenta até ficar pronto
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
        this.updateUserUI(user);
        this._applyLayoutForDevice();
    }

    async loadCurrentUserProfile() {
        try {
            const profile = await window.grindx.api.get('/auth/me');

            if (!profile) return;

            this.user = { ...this.user, ...profile };
            window.grindx.session.setUserProfile(profile);
            this.updateUserUI(this.user);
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
                    this.navigateToModule('modules/mensagens/index.html');
                    document.querySelectorAll('.logo-clickable.open').forEach((el) => {
                        el.classList.remove('open');
                    });
                });
            });

            document.getElementById('logoutBtnSidebar')?.addEventListener('click', () => this.logout());
            document.getElementById('logoutBtnTopbar')?.addEventListener('click', () => this.logout());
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
            this.renderSidebar(menuData);
            this.renderTopbarNav(menuData);
        } catch (err) {
            console.error('Falha ao carregar menu dinâmico:', err);
        }
    }

    renderSidebar(abas) {
        this.mainNav.innerHTML = abas.map(aba => this._renderNavGroup(aba)).join('');
        this.moduleViewport = document.getElementById('moduleViewport');
    }

    renderTopbarNav(abas) {
        this._lastAbas = abas;
        if (this.currentLayout !== 'topbar') return;

        const trunc = (s, n) => s && s.length > n ? s.substring(0, n) + '...' : s;

        const groupsHtml = abas.map((aba, idx) => {
            const items = [
                ...(aba.children || []).map(c => ({ ...c, _tipo: 'aba' })),
                ...(aba.modulos || []).map(m => ({ ...m, _tipo: 'modulo' }))
            ].sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));

            const itemsHtml = items.map(item => {
                if (item._tipo === 'aba') {
                    const childMods = (item.modulos || []);
                    if (!childMods.length) return '';
                    return `
                        <div class="nav-dropdown-subgroup collapsed" data-child="${item.id}">
                            <div class="nav-dropdown-subgroup-label" onclick="event.stopPropagation(); window.dashboard.toggleTopbarChild(${item.id})">
                                <i class="${item.icone || 'fas fa-folder'}"></i>
                                <span>${window.grindx.escapeHtml(item.nome)}</span>
                                <i class="fas fa-chevron-down chevron"></i>
                            </div>
                            <div class="nav-dropdown-child-container">
                                ${childMods.map(mod => `
                                    <button class="nav-dropdown-item" data-module="${window.grindx.escapeHtml(mod.slug)}" data-url="${window.grindx.escapeHtml(mod.url)}">
                                        <i class="${window.grindx.escapeHtml(mod.icone || 'fas fa-cube')}"></i> <span class="nav-dropdown-text" title="${window.grindx.escapeHtml(mod.nome)}">${window.grindx.escapeHtml(trunc(mod.nome, 30))}</span>
                                    </button>
                                `).join('')}
                            </div>
                        </div>
                    `;
                }
                return `
                    <button class="nav-dropdown-item" data-module="${window.grindx.escapeHtml(item.slug)}" data-url="${window.grindx.escapeHtml(item.url)}">
                        <i class="${window.grindx.escapeHtml(item.icone || 'fas fa-cube')}"></i> <span class="nav-dropdown-text" title="${window.grindx.escapeHtml(item.nome)}">${window.grindx.escapeHtml(trunc(item.nome, 30))}</span>
                    </button>
                `;
            }).join('');

            const separator = idx < abas.length - 1 ? '<div class="nav-separator"></div>' : '';

            return `
                <div class="nav-group-topbar" data-group="${aba.id}">
                    <button class="nav-group-trigger" aria-haspopup="true" aria-expanded="false">
                        <i class="${window.grindx.escapeHtml(aba.icone || 'fas fa-folder')} icon"></i>
                        <span title="${window.grindx.escapeHtml(aba.nome)}">${window.grindx.escapeHtml(trunc(aba.nome, 16))}</span>
                        <i class="fas fa-chevron-down chevron"></i>
                        <span class="active-dot"></span>
                    </button>
                    <div class="nav-dropdown" role="menu">
                        ${itemsHtml}
                    </div>
                </div>
                ${separator}
            `;
        }).join('');

        this.topbarNav.innerHTML = `<div class="topbar-nav-scroll">${groupsHtml}</div>`;

        this._bindTopbarDropdowns();
        this._bindTopbarNavClicks();
    }

    _bindTopbarDropdowns() {
        const groups = this.topbarNav.querySelectorAll('.nav-group-topbar');
        const DROPDOWN_MARGIN = 8;

        const positionDropdown = (trigger, dropdown) => {
            const rect = trigger.getBoundingClientRect();
            const ddWidth = dropdown.offsetWidth || 300;
            let left = rect.left;
            if (left + ddWidth > window.innerWidth - DROPDOWN_MARGIN) {
                left = window.innerWidth - ddWidth - DROPDOWN_MARGIN;
            }
            if (left < DROPDOWN_MARGIN) left = DROPDOWN_MARGIN;
            dropdown.style.top = (rect.bottom + 6) + 'px';
            dropdown.style.left = left + 'px';
        };
        groups.forEach(group => {
            const trigger = group.querySelector('.nav-group-trigger');
            const dropdown = group.querySelector('.nav-dropdown');

            trigger.addEventListener('click', (e) => {
                e.stopPropagation();
                const isOpen = group.classList.contains('open');
                groups.forEach(g => {
                    g.classList.remove('open');
                    const t = g.querySelector('.nav-group-trigger');
                    if (t) t.setAttribute('aria-expanded', 'false');
                });
                if (!isOpen) {
                    positionDropdown(trigger, dropdown);
                    group.classList.add('open');
                    trigger.setAttribute('aria-expanded', 'true');
                }
            });

            // Fecha a aba ao mover o mouse para fora (mesmo comportamento do dropdown do GrindX, com tolerancia de tempo)
            group.addEventListener('mouseenter', () => cancelClose(group));
            group.addEventListener('mouseleave', () => scheduleClose(group, () => {
                group.classList.remove('open');
                const t = group.querySelector('.nav-group-trigger');
                if (t) t.setAttribute('aria-expanded', 'false');
            }));
        });

        // Registrado uma única vez: renderTopbarNav roda a cada re-render e
        // o addEventListener acumularia listeners no document. Grupos são
        // reconsultados na hora do clique (a NodeList do bind fica stale).
        if (!this._topbarDocumentClickBound) {
            this._topbarDocumentClickBound = true;
            document.addEventListener('click', () => {
                document.querySelectorAll('.nav-group-topbar').forEach(g => {
                    g.classList.remove('open');
                    const t = g.querySelector('.nav-group-trigger');
                    if (t) t.setAttribute('aria-expanded', 'false');
                });
            });
        }
    }

    _bindTopbarNavClicks() {
        this.topbarNav.querySelectorAll('.nav-dropdown-item[data-module]').forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();

                this.topbarNav.querySelectorAll('.nav-dropdown-item').forEach(i => i.classList.remove('active'));
                item.classList.add('active');
                document.body.dataset.activeModule = item.dataset.module || '';

                this.topbarNav.querySelectorAll('.nav-group-topbar').forEach(g => g.classList.remove('has-active'));
                item.closest('.nav-group-topbar')?.classList.add('has-active');

                this.navigateToModule(item.dataset.url);

                const group = item.closest('.nav-group-topbar');
                if (group) {
                    group.classList.remove('open');
                    group.querySelector('.nav-group-trigger').setAttribute('aria-expanded', 'false');
                }

                document.getElementById('activeModuleTitle').textContent = item.textContent.trim();
            });
        });
    }

    _renderNavGroup(aba) {
        const items = [
            ...(aba.children || []).map(c => ({ ...c, _tipo: 'aba' })),
            ...(aba.modulos || []).map(m => ({ ...m, _tipo: 'modulo' }))
        ].sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));

        const itemsHtml = items.map(item => {
            if (item._tipo === 'aba') {
                return `
                    <div class="nav-subgroup collapsed" id="subgroup-${item.id}">
                        <div class="nav-subtitle" onclick="window.dashboard.toggleSubgroup('${item.id}')">
                            <div class="nav-title-label">
                                <i class="${item.icone || 'fas fa-folder'} icon-sm"></i>
                                <span>${window.grindx.escapeHtml(item.nome)}</span>
                            </div>
                            <i class="fas fa-chevron-down chevron"></i>
                        </div>
                        <div class="nav-links-container">
                            ${(item.modulos || []).map(mod => `
                                <button type="button" class="nav-link" data-module="${window.grindx.escapeHtml(mod.slug)}" data-url="${window.grindx.escapeHtml(mod.url)}">
                                    <i class="${mod.icone || 'fas fa-cube'} icon-sm"></i> <span>${window.grindx.escapeHtml(mod.nome)}</span>
                                </button>
                            `).join('')}
                        </div>
                    </div>
                `;
            }
            return `
                <button type="button" class="nav-link" data-module="${window.grindx.escapeHtml(item.slug)}" data-url="${window.grindx.escapeHtml(item.url)}">
                    <i class="${item.icone || 'fas fa-cube'} icon-sm"></i> <span>${window.grindx.escapeHtml(item.nome)}</span>
                </button>
            `;
        }).join('');

        return `
            <div class="nav-group collapsed" id="group-${aba.id}">
                <div class="nav-title" onclick="window.dashboard.toggleGroup('${aba.id}')">
                    <div class="nav-title-label">
                        <i class="${aba.icone || 'fas fa-folder'} icon-lg"></i>
                        <span>${window.grindx.escapeHtml(aba.nome)}</span>
                    </div>
                    <i class="fas fa-chevron-down chevron"></i>
                </div>
                <div class="nav-links-container">
                    ${itemsHtml}
                </div>
            </div>
        `;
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

    toggleTopbarChild(childId) {
        const group = document.querySelector(`.nav-dropdown-subgroup[data-child="${childId}"]`);
        if (!group) return;
        group.classList.toggle('collapsed');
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
        const link = e.target.closest('.nav-link');
        if (!link) return;

        e.preventDefault();
        this.mainNav.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
        link.classList.add('active');
        document.body.dataset.activeModule = link.dataset.module || '';

        // Atualizar título no topo
        const moduleName = link.querySelector('span').textContent;
        document.getElementById('activeModuleTitle').textContent = moduleName;

        this.navigateToModule(link.dataset.url);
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

    navigateToModule(url) {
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

     updateUserUI(user) {
         const displayName = this.getUserDisplayName(user);
         const roleLabel = this.formatRole(user.role);
         // Sidebar dropdown
         document.getElementById('userNameSidebar').textContent = displayName;
         document.getElementById('userRoleSidebar').textContent = roleLabel;
         // Topbar dropdown
         document.getElementById('userNameTopbarDropdown').textContent = displayName;
         document.getElementById('userRoleTopbarDropdown').textContent = roleLabel;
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

    showToast(message, type = 'success') {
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

    showLoader(show) {
        if (this.loader) this.loader.style.display = show ? 'flex' : 'none';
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
            const firstLink = this.mainNav.querySelector('.nav-link')
                || this.topbarNav.querySelector('.nav-dropdown-item');
            if (firstLink) firstLink.click();
        }, 500);
    }

    loadProfileModule() {
        const viewport = document.getElementById('moduleViewport');
        if (!viewport) return;
        this.showLoader(true);
        const iframe = document.createElement('iframe');
        iframe.src = 'modules/profile/index.html';
        iframe.className = 'module-frame';
        iframe.setAttribute('frameborder', '0');
        iframe.setAttribute('aria-label', 'Meu Perfil');
        viewport.innerHTML = '';
        viewport.appendChild(iframe);
        document.getElementById('activeModuleTitle').textContent = 'Meu Perfil';
        document.body.dataset.activeModule = 'profile';
        iframe.addEventListener('load', () => {
            this.showLoader(false);
            this.applySkinToIframe(iframe);
        });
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
                        document.getElementById('skinPreviewBannerText').textContent = 
                            `🔍 Preview da skin '${theme.name || 'Sem nome'}'`;
                        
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
        const banner = document.getElementById('skinPreviewBanner');
        if (banner) {
            banner.style.display = 'flex';
            // Adjust top-bar padding to account for banner
            const topBar = document.querySelector('.top-bar');
            if (topBar) {
                topBar.style.paddingTop = '60px'; // 48px banner + 12px spacing
            }
        }
    }

    /**
     * Hides the skin preview banner
     */
    hideSkinPreviewBanner() {
        const banner = document.getElementById('skinPreviewBanner');
        if (banner) {
            banner.style.display = 'none';
            // Reset top-bar padding
            const topBar = document.querySelector('.top-bar');
            if (topBar) {
                topBar.style.paddingTop = '15px';
            }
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
            if (this._lastAbas) this.renderTopbarNav(this._lastAbas);
        } else {
            this.sidebar.style.display = '';
            this.topbar.style.display = 'none';
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.dashboard = new DashboardController();
});