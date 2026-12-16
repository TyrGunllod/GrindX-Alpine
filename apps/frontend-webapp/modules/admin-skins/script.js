/**
 * ADMIN SKINS MODULE - GrindX v2
 * Gestão de skins/temas com modo avançado, templates, e preview expandido.
 *
 * Padrão Alpine CSP: this.form é a fonte única do formulário (x-model de path
 * aninhado — picker e input de texto compartilham o mesmo prop). Previews de
 * seção e uploads ficam imperativos: estilizam/ler nós estáticos, não criam DOM.
 */

class AdminSkinsController extends window.grindx.controllers.BaseController {
    constructor() {
        super();
        this.skins = [];
        this.templates = [];
        this.editingSkinId = null;
        this.currentLogoUrl = null;
        this.pendingLogoFile = null;
        this.advancedMode = false;
        this.customFonts = [];
        this.iconFont = null;
        this.iconFontName = '';
        this._currentSnapshot = null;
        this._originalSnapshot = null;
        this.apiBase = window.grindx.config.API_BASE_URL;

        this.modalOpen = false;
        this.templateOpen = false;
        this.modalTitle = 'Nova Skin';
        this.saving = false;

        this.form = this._defaultForm();
    }

    _defaultForm() {
        return {
            name: '',
            company_name: '',
            layout_mode: 'topbar',
            colorPrimary: '#00c2e0',
            colorDanger: '#ef4444',
            colorSuccess: '#10b981',
            colorWarning: '#f59e0b',
            colorBgMain: '#f8fafc',
            colorBgCard: '#ffffff',
            colorPrimaryHover: '#00a8c4',
            colorTextMain: '#1e293b',
            colorTextMuted: '#64748b',
            colorBorderColor: '#e2e8f0',
            colorFocusRing: 'rgba(0, 194, 224, 0.35)',
            colorBgMainDark: '#0f172a',
            colorBgCardDark: '#1e293b',
            colorTextMainDark: '#f8fafc',
            colorTextMutedDark: '#94a3b8',
            colorBorderColorDark: 'rgba(255, 255, 255, 0.05)',
            fontHeading: 'Barlow Condensed',
            fontBody: 'DM Sans',
            fontModule: 'DM Sans',
            radiusSm: '0.25rem',
            radiusMd: '0.5rem',
            radiusLg: '0.75rem',
            radiusXl: '1.5rem',
            shadowCard: '0 10px 25px rgba(0,0,0,0.1)',
            shadowModal: '0 20px 25px -5px rgba(0,0,0,0.2)',
        };
    }

    async init() {
        if (!this.requireAuth('../../index.html')) return;
        this.setBadgeVersao();
        this.setupUploads();
        await this.loadSkins();
        await this.loadTemplates();
    }

    // Getters — lógica de template fica no controller (build CSP)
    get copyrightText() {
        if (!this.form.company_name) return '';
        const year = new Date().getFullYear();
        return `© ${year} ${this.form.company_name}. Todos os direitos reservados.`;
    }

    get skinsVazios() {
        return this.skins.length === 0;
    }

    get resetVisible() {
        const snap = this._originalSnapshot || this._currentSnapshot;
        return Boolean(snap && this._hasFormChanges());
    }

    setupUploads() {
        // Uploads e backdrop ficam imperativos: nós estáticos, sem estado reativo.
        const fontUploadArea = document.getElementById('fontUploadArea');
        const fontFileInput = document.getElementById('customFontFile');
        if (fontUploadArea && fontFileInput) {
            fontUploadArea.addEventListener('click', () => fontFileInput.click());
            fontFileInput.addEventListener('change', (e) => this.processFontZip(e));
        }

        const iconUploadArea = document.getElementById('iconUploadArea');
        const iconFileInput = document.getElementById('iconFontFile');
        if (iconUploadArea && iconFileInput) {
            iconUploadArea.addEventListener('click', () => iconFileInput.click());
            iconFileInput.addEventListener('change', (e) => this.processIconFont(e));
        }

        const logoFile = document.getElementById('logoFile');
        const uploadArea = document.querySelector('.upload-area');
        if (logoFile && uploadArea) {
            uploadArea.addEventListener('click', () => logoFile.click());
            logoFile.addEventListener('change', (e) => this.handleLogoUpload(e));
        }

        document.getElementById('templateModal')?.addEventListener('click', (e) => {
            if (e.target === e.currentTarget) this.closeTemplatePicker();
        });
    }

    previewColor(obj, key, fallback) {
        const colors = obj || {};
        return colors[key] || fallback;
    }

    isValidHex(hex) {
        return /^#([0-9A-F]{3}){1,2}$/i.test(hex);
    }

    async loadSkins() {
        try {
            this.skins = await window.grindx.api.get('/themes');
        } catch (e) {
            console.error('Erro ao carregar skins:', e);
        }
    }

    async loadTemplates() {
        try {
            this.templates = await window.grindx.api.get('/themes/templates');
        } catch (e) {
            console.error('Erro ao carregar templates:', e);
        }
    }

    async importSkin() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.style.display = 'none';
        document.body.appendChild(input);

        input.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) {
                document.body.removeChild(input);
                return;
            }

            try {
                const text = await file.text();
                const skinData = JSON.parse(text);

                // Validate required fields
                if (!skinData.name) {
                    alert('Arquivo JSON inválido: campo "name" é obrigatório.');
                    document.body.removeChild(input);
                    return;
                }

                // Send to API
                const importedSkin = await window.grindx.api.post('/themes', skinData);
                this._originalSnapshot = { ...importedSkin, customFonts: [] };

                await this.loadSkins();
                alert(`Skin "${skinData.name}" importada com sucesso!`);
            } catch (err) {
                console.error('Erro ao importar skin:', err);
                alert(err.message || 'Erro ao processar o arquivo JSON.');
            }

            document.body.removeChild(input);
        });

        input.click();
    }

    async editSkin(id) {
        const skin = this.skins.find(s => s.id === id);
        if (!skin) return;

        this.editingSkinId = id;
        this.currentLogoUrl = skin.logo_url || null;
        this.pendingLogoFile = null;
        this.modalTitle = `Editar: ${skin.name}`;

        const colors = skin.colors || {};
        const fonts = skin.fonts || {};
        const tokens = skin.tokens || {};
        this.form = {
            ...this._defaultForm(),
            name: skin.name || '',
            company_name: skin.company_name || '',
            colorPrimary: colors['--skin-primary'] || '#00c2e0',
            colorDanger: colors['--skin-danger'] || '#ef4444',
            colorSuccess: colors['--skin-success'] || '#10b981',
            colorWarning: colors['--skin-warning'] || '#f59e0b',
            colorBgMain: colors['--skin-bg-main'] || '#f8fafc',
            colorBgCard: colors['--skin-bg-card'] || '#ffffff',
            colorPrimaryHover: colors['--skin-primary-hover'] || '#00a8c4',
            colorTextMain: colors['--skin-text-main'] || '#1e293b',
            colorTextMuted: colors['--skin-text-muted'] || '#64748b',
            colorBorderColor: colors['--skin-border-color'] || '#e2e8f0',
            colorFocusRing: colors['--skin-focus-ring'] || 'rgba(0, 194, 224, 0.35)',
            colorBgMainDark: colors['--skin-bg-main-dark'] || '#0f172a',
            colorBgCardDark: colors['--skin-bg-card-dark'] || '#1e293b',
            colorTextMainDark: colors['--skin-text-main-dark'] || '#f8fafc',
            colorTextMutedDark: colors['--skin-text-muted-dark'] || '#94a3b8',
            colorBorderColorDark: colors['--skin-border-color-dark'] || 'rgba(255, 255, 255, 0.05)',
            fontHeading: fonts.heading || 'Barlow Condensed',
            fontBody: fonts.body || 'DM Sans',
            fontModule: fonts.nav || 'DM Sans',
            radiusSm: tokens['--skin-radius-sm'] || '0.25rem',
            radiusMd: tokens['--skin-radius-md'] || '0.5rem',
            radiusLg: tokens['--skin-radius-lg'] || '0.75rem',
            radiusXl: tokens['--skin-radius-xl'] || '1.5rem',
            shadowCard: tokens['--skin-shadow-card'] || '0 10px 25px rgba(0,0,0,0.1)',
            shadowModal: tokens['--skin-shadow-modal'] || '0 20px 25px -5px rgba(0,0,0,0.2)',
        };

        this.customFonts = (fonts.custom || []).map(f => ({ name: f.name, data: f.data, format: f.format }));
        this._populateFontDropdowns();

        const icons = fonts.icons || {};
        this.iconFont = icons.url ? { name: icons.name, url: icons.url, format: icons.format } : null;
        this.iconFontName = icons.name || '';

        this._currentSnapshot = { ...skin, customFonts: [...this.customFonts] };
        await this._loadOriginalSnapshot(id);
        this.previewSkin();
        this.openModal();
    }

    async _loadOriginalSnapshot(id) {
        // Try API endpoint first (most reliable)
        try {
            const data = await window.grindx.api.get(`/themes/${id}/original-snapshot`);
            this._originalSnapshot = { ...data, customFonts: [] };
            return;
        } catch (_) {}

        // Fallback: try JSON file by slug (from name)
        const tryFetch = async (url) => {
            try {
                const resp = await fetch(url);
                if (resp.ok) return resp.json();
            } catch (_) {}
            return null;
        };

        if (this._currentSnapshot) {
            const slug = this._currentSnapshot.name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '');
            const data = await tryFetch(`../../skins/${slug}.json`);
            if (data) {
                this._originalSnapshot = { ...data, customFonts: [] };
                return;
            }
        }

        this._originalSnapshot = this._currentSnapshot ? { ...this._currentSnapshot } : null;
    }

    _populateFontDropdowns() {
        const customNames = this.customFonts.map(f => f.name);
        ['fontHeading', 'fontBody', 'fontModule'].forEach(id => {
            const sel = document.getElementById(id);
            if (!sel) return;
            const builtIn = sel.querySelectorAll('option:not(.custom-font-option)');
            const currentValue = this.form[id === 'fontHeading' ? 'fontHeading' : id === 'fontBody' ? 'fontBody' : 'fontModule'];
            sel.innerHTML = '';
            builtIn.forEach(opt => sel.appendChild(opt.cloneNode(true)));
            customNames.forEach(name => {
                const opt = document.createElement('option');
                opt.value = name;
                opt.textContent = name;
                opt.className = 'custom-font-option';
                sel.appendChild(opt);
            });
            sel.value = currentValue;
        });
    }

    async processFontZip(e) {
        const file = e.target.files[0];
        if (!file) return;
        if (!file.name.toLowerCase().endsWith('.zip')) {
            alert('Selecione um arquivo ZIP.');
            return;
        }

        const statusEl = document.getElementById('fontImportStatus');
        const preview = document.getElementById('fontUploadPreview');

        statusEl.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processando ZIP...';

        try {
            const arrayBuf = await file.arrayBuffer();
            const zip = await JSZip.loadAsync(arrayBuf);

            const fontFiles = [];
            zip.forEach((relPath, entry) => {
                if (!entry.dir) {
                    const ext = relPath.split('.').pop().toLowerCase();
                    if (['ttf', 'otf', 'woff', 'woff2'].includes(ext)) {
                        fontFiles.push({ entry, name: relPath.split('/').pop(), ext });
                    }
                }
            });

            if (fontFiles.length === 0) {
                statusEl.innerHTML = '<span style="color: var(--skin-danger);">Nenhum arquivo de fonte encontrado no ZIP.</span>';
                return;
            }

            let imported = 0;
            let skipped = 0;

            for (const ff of fontFiles) {
                const blob = await ff.entry.async('blob');
                const buf = await blob.arrayBuffer();
                let fontName = null;

                try {
                    const parsed = opentype.parse(buf);
                    fontName = parsed?.names?.fontFamily?.en || parsed?.names?.fontFamily || null;
                } catch (_) {
                    // fallback: use filename without extension
                }

                if (!fontName) {
                    fontName = ff.name.replace(/\.[^.]+$/, '');
                }

                if (this.customFonts.some(f => f.name.toLowerCase() === fontName.toLowerCase())) {
                    skipped++;
                    continue;
                }

                const formatMap = { ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' };
                const format = formatMap[ff.ext] || ff.ext;

                // Upload font file to server
                statusEl.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Enviando ${fontName}...`;
                const formData = new FormData();
                const fontFile = new File([blob], ff.name, { type: 'application/octet-stream' });
                formData.append('file', fontFile);

                const result = await window.grindx.api.post('/themes/fonts-icons/upload', formData, { rawBody: true });

                this.customFonts.push({ name: fontName, url: result.url, format });
                imported++;
            }

        this._populateFontDropdowns();

        if (imported > 0) {
                statusEl.innerHTML = `<span style="color: var(--skin-success);">${imported} fonte(s) importada(s)${skipped > 0 ? `, ${skipped} ignorada(s) (já existem)` : ''}.</span>`;
                this.previewSkin();
            } else if (skipped > 0) {
                statusEl.innerHTML = `<span style="color: var(--skin-warning);">Todas as ${skipped} fonte(s) já foram importadas.</span>`;
            }
        } catch (err) {
            console.error('Erro ao processar ZIP:', err);
            statusEl.innerHTML = `<span style="color: var(--skin-danger);">${err.message || 'Erro ao processar o arquivo ZIP.'}</span>`;
        }

        if (preview) {
            preview.innerHTML = `<i class="fas fa-file-archive"></i><span>${file.name}</span>`;
        }
        e.target.value = '';
    }

    async processIconFont(e) {
        const file = e.target.files[0];
        if (!file) return;

        const allowedExts = ['.woff2', '.woff', '.ttf', '.otf'];
        const ext = '.' + file.name.split('.').pop().toLowerCase();
        if (!allowedExts.includes(ext)) {
            alert('Formato nao suportado. Use .woff2, .woff, .ttf ou .otf.');
            return;
        }

        const name = this.iconFontName.trim() || file.name.replace(/\.[^.]+$/, '');
        const statusEl = document.getElementById('iconImportStatus');
        const preview = document.getElementById('iconUploadPreview');

        statusEl.textContent = 'Enviando...';
        statusEl.className = 'font-import-status';

        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('type', 'icon');

            const data = await window.grindx.api.post(
                '/themes/fonts-icons/upload', formData, { rawBody: true }
            );
            this.iconFont = { name, url: data.url, format: ext.replace('.', '') };

            statusEl.textContent = `Fonte de icones "${name}" importada com sucesso.`;
            statusEl.className = 'font-import-status success';
            preview.innerHTML = `<i class="fas fa-check-circle" style="color:var(--skin-success, #22c55e)"></i> <span>${name}</span>`;
            this.previewSkin();
        } catch (err) {
            statusEl.textContent = err.message;
            statusEl.className = 'font-import-status error';
        }
    }

    removeIconFont() {
        this.iconFont = null;
        this.iconFontName = '';
        document.getElementById('iconFontFile').value = '';
        document.getElementById('iconImportStatus').textContent = '';
        document.getElementById('iconImportStatus').className = 'font-import-status';
        document.getElementById('iconUploadPreview').innerHTML = '<i class="fas fa-icons"></i> <span>Clique para selecionar um arquivo de fonte</span>';
        this.previewSkin();
    }

    async saveSkin() {
        const name = this.form.name.trim();
        if (!name) {
            alert('Nome da skin é obrigatório');
            return;
        }

        const f = this.form;
        const data = {
            name,
            company_name: f.company_name || null,
            copyright_text: this.copyrightText || null,
            logo_url: this.currentLogoUrl,
            colors: {
                '--skin-primary': f.colorPrimary,
                '--skin-danger': f.colorDanger,
                '--skin-success': f.colorSuccess,
                '--skin-warning': f.colorWarning,
                '--skin-bg-main': f.colorBgMain,
                '--skin-bg-card': f.colorBgCard,
                '--skin-primary-hover': f.colorPrimaryHover,
                '--skin-text-main': f.colorTextMain,
                '--skin-text-muted': f.colorTextMuted,
                '--skin-border-color': f.colorBorderColor,
                '--skin-focus-ring': f.colorFocusRing,
                '--skin-bg-main-dark': f.colorBgMainDark,
                '--skin-bg-card-dark': f.colorBgCardDark,
                '--skin-text-main-dark': f.colorTextMainDark,
                '--skin-text-muted-dark': f.colorTextMutedDark,
                '--skin-border-color-dark': f.colorBorderColorDark,
            },
            fonts: {
                heading: f.fontHeading,
                body: f.fontBody,
                nav: f.fontModule,
                custom: this.customFonts,
                icons: this.iconFont || null,
            },
            icon_library: 'fontawesome',
            tokens: {
                '--skin-radius-sm': f.radiusSm,
                '--skin-radius-md': f.radiusMd,
                '--skin-radius-lg': f.radiusLg,
                '--skin-radius-xl': f.radiusXl,
                '--skin-shadow-card': f.shadowCard,
                '--skin-shadow-modal': f.shadowModal,
            },
        };

        this.saving = true;

        try {
            const savedSkin = this.editingSkinId
                ? await window.grindx.api.put(`/themes/${this.editingSkinId}`, data)
                : await window.grindx.api.post('/themes', data);

            if (this.pendingLogoFile) {
                await this.uploadLogo(this.pendingLogoFile, savedSkin.id);
            }

            this._currentSnapshot = { ...savedSkin, customFonts: [...this.customFonts] };
            this.editingSkinId = savedSkin.id;

            this.closeModal();
            await this.loadSkins();
            this.toastSuccess('Skin salva com sucesso.');
            setTimeout(() => {
                if (window.parent !== window) {
                    // Limpa cache do pai antes de recarregar
                    const companyId = window.grindx.session.getUserProfile()?.empresa_id;
                    if (companyId && window.parent.skinLoader) {
                        window.parent.skinLoader.clearCache(parseInt(companyId));
                    }
                    window.parent.location.reload();
                } else {
                    const companyId = window.grindx.session.getUserProfile()?.empresa_id;
                    if (companyId && window.skinLoader) {
                        window.skinLoader.clearCache(parseInt(companyId));
                    }
                    location.reload();
                }
            }, 1500);
        } catch (e) {
            console.error('Erro ao salvar skin:', e);
            this.toastError(e);
        } finally {
            this.saving = false;
        }
    }

    async activateSkin(id) {
        try {
            await window.grindx.api.post(`/themes/${id}/activate`);
            await this.loadSkins();
            this.toastSuccess('Skin ativada com sucesso.');
            setTimeout(() => {
                if (window.parent !== window) {
                    const companyId = window.grindx.session.getUserProfile()?.empresa_id;
                    if (companyId && window.parent.skinLoader) {
                        window.parent.skinLoader.clearCache(parseInt(companyId));
                    }
                    window.parent.location.reload();
                } else {
                    const companyId = window.grindx.session.getUserProfile()?.empresa_id;
                    if (companyId && window.skinLoader) {
                        window.skinLoader.clearCache(parseInt(companyId));
                    }
                    const companyIdReload = window.grindx.session.getUserProfile()?.empresa_id;
                    if (companyIdReload && window.skinLoader) {
                        window.skinLoader.reload(parseInt(companyIdReload));
                    }
                }
            }, 1500);
        } catch (e) {
            console.error('Erro ao ativar skin:', e);
            this.toastError(e);
        }
    }

    async deleteSkin(id) {
        if (!confirm('Tem certeza que deseja excluir esta skin?')) return;

        try {
            await window.grindx.api.delete(`/themes/${id}`);
            await this.loadSkins();
            this.toastSuccess('Skin excluída com sucesso.');
        } catch (e) {
            console.error('Erro ao excluir skin:', e);
            this.toastError(e);
        }
    }

    previewSkin() {
        const f = this.form;
        const colors = {
            '--skin-primary': f.colorPrimary,
            '--skin-danger': f.colorDanger,
            '--skin-success': f.colorSuccess,
            '--skin-warning': f.colorWarning,
            '--skin-bg-main': f.colorBgMain,
            '--skin-bg-card': f.colorBgCard,
            '--skin-primary-hover': f.colorPrimaryHover,
            '--skin-text-main': f.colorTextMain,
            '--skin-text-muted': f.colorTextMuted,
            '--skin-border-color': f.colorBorderColor,
            '--skin-focus-ring': f.colorFocusRing,
            '--skin-bg-main-dark': f.colorBgMainDark,
            '--skin-bg-card-dark': f.colorBgCardDark,
            '--skin-text-main-dark': f.colorTextMainDark,
            '--skin-text-muted-dark': f.colorTextMutedDark,
            '--skin-border-color-dark': f.colorBorderColorDark,
        };

        const fonts = {
            heading: f.fontHeading,
            body: f.fontBody,
            nav: f.fontModule,
            custom: this.customFonts,
        };

        if (window.skinLoader) {
            window.skinLoader.applyPreviewColors(colors);
            window.skinLoader._applyFonts(fonts);
        }

        if (this.iconFont) {
            window.skinLoader._applyIconFont(this.iconFont);
        } else {
            window.skinLoader._removeIconFont();
        }

        this._updateSectionPreviews();
    }

    _updateSectionPreviews() {
        const g = (id) => document.getElementById(id);
        const f = this.form;

        // Basic Colors preview
        const basicInner = g('previewBasic')?.querySelector('.section-preview-inner');
        if (basicInner) {
            basicInner.style.background = f.colorBgMain;
            basicInner.style.color = f.colorTextMain;
            if (g('pbBtn')) { g('pbBtn').style.background = f.colorPrimary; g('pbBtn').style.color = '#fff'; }
            if (g('pbSuccess')) { g('pbSuccess').style.background = f.colorSuccess; g('pbSuccess').style.color = '#fff'; }
            if (g('pbDanger')) { g('pbDanger').style.background = f.colorDanger; g('pbDanger').style.color = '#fff'; }
            if (g('pbWarning')) { g('pbWarning').style.background = f.colorWarning; g('pbWarning').style.color = '#fff'; }
            if (g('pbCard')) {
                g('pbCard').style.background = f.colorBgCard;
                g('pbCard').style.borderColor = f.colorBorderColor;
                g('pbCard').style.color = f.colorTextMain;
            }
        }

        // Advanced Colors preview
        const advInner = g('previewAdvanced')?.querySelector('.section-preview-inner');
        if (advInner) {
            advInner.style.background = f.colorBgMain;
            if (g('paBtn')) { g('paBtn').style.background = f.colorPrimaryHover; g('paBtn').style.color = '#fff'; }
            if (g('paTextMain')) g('paTextMain').style.color = f.colorTextMain;
            if (g('paTextMuted')) g('paTextMuted').style.color = f.colorTextMuted;
            if (g('paBorder')) {
                g('paBorder').style.borderColor = f.colorBorderColor;
                g('paBorder').style.background = f.colorBgCard;
                g('paBorder').style.color = f.colorTextMain;
            }
            if (g('paFocus')) {
                g('paFocus').style.borderColor = f.colorBorderColor;
                g('paFocus').style.boxShadow = `0 0 0 2px ${f.colorFocusRing}`;
                g('paFocus').style.background = f.colorBgCard;
                g('paFocus').style.color = f.colorTextMain;
            }
        }

        // Dark Mode preview
        const darkInner = g('previewDark')?.querySelector('.section-preview-inner');
        if (darkInner) {
            darkInner.style.background = f.colorBgMainDark;
            darkInner.style.color = f.colorTextMainDark;
            if (g('pdBtn')) { g('pdBtn').style.background = f.colorTextMainDark; g('pdBtn').style.color = f.colorBgMainDark; }
            if (g('pdSuccess')) { g('pdSuccess').style.background = f.colorTextMainDark; g('pdSuccess').style.color = f.colorBgMainDark; }
            if (g('pdDanger')) { g('pdDanger').style.background = f.colorTextMutedDark; g('pdDanger').style.color = f.colorBgMainDark; }
            if (g('pdCard')) {
                g('pdCard').style.background = f.colorBgCardDark;
                g('pdCard').style.borderColor = f.colorBorderColorDark;
                g('pdCard').style.color = f.colorTextMainDark;
            }
        }

        // Fonts preview
        if (g('pfHeading')) g('pfHeading').style.fontFamily = f.fontHeading;
        if (g('pfBody')) g('pfBody').style.fontFamily = f.fontBody;
        if (g('pfModule')) g('pfModule').style.fontFamily = f.fontModule;

        // Tokens Extras preview
        if (g('previewTokens')) {
            if (g('ptRadiusSm')) {
                g('ptRadiusSm').style.borderRadius = f.radiusSm;
                g('ptRadiusSm').style.background = f.colorBgCard;
                g('ptRadiusSm').style.borderColor = f.colorBorderColor;
                g('ptRadiusSm').style.color = f.colorTextMain;
            }
            if (g('ptRadiusMd')) {
                g('ptRadiusMd').style.borderRadius = f.radiusMd;
                g('ptRadiusMd').style.background = f.colorBgCard;
                g('ptRadiusMd').style.borderColor = f.colorBorderColor;
                g('ptRadiusMd').style.color = f.colorTextMain;
            }
            if (g('ptRadiusLg')) {
                g('ptRadiusLg').style.borderRadius = f.radiusLg;
                g('ptRadiusLg').style.background = f.colorBgCard;
                g('ptRadiusLg').style.borderColor = f.colorBorderColor;
                g('ptRadiusLg').style.color = f.colorTextMain;
            }
            if (g('ptRadiusXl')) {
                g('ptRadiusXl').style.borderRadius = f.radiusXl;
                g('ptRadiusXl').style.background = f.colorBgCard;
                g('ptRadiusXl').style.borderColor = f.colorBorderColor;
                g('ptRadiusXl').style.color = f.colorTextMain;
            }
            if (g('ptShadowCard')) {
                g('ptShadowCard').style.boxShadow = f.shadowCard;
                g('ptShadowCard').style.background = f.colorBgCard;
                g('ptShadowCard').style.borderColor = f.colorBorderColor;
            }
            if (g('ptShadowModal')) {
                g('ptShadowModal').style.boxShadow = f.shadowModal;
                g('ptShadowModal').style.background = f.colorBgCard;
                g('ptShadowModal').style.borderColor = f.colorBorderColor;
            }
        }
    }

    _applySnapshot(snap) {
        const c = snap.colors || {};
        const fm = snap.fonts || {};
        const t = snap.tokens || {};

        this.form = {
            ...this._defaultForm(),
            name: snap.name || '',
            company_name: snap.company_name || '',
            layout_mode: snap.layout_mode || 'topbar',
            colorPrimary: c['--skin-primary'] || '#00c2e0',
            colorDanger: c['--skin-danger'] || '#ef4444',
            colorSuccess: c['--skin-success'] || '#10b981',
            colorWarning: c['--skin-warning'] || '#f59e0b',
            colorBgMain: c['--skin-bg-main'] || '#f8fafc',
            colorBgCard: c['--skin-bg-card'] || '#ffffff',
            colorPrimaryHover: c['--skin-primary-hover'] || '#00a8c4',
            colorTextMain: c['--skin-text-main'] || '#1e293b',
            colorTextMuted: c['--skin-text-muted'] || '#64748b',
            colorBorderColor: c['--skin-border-color'] || '#e2e8f0',
            colorFocusRing: c['--skin-focus-ring'] || 'rgba(0, 194, 224, 0.35)',
            colorBgMainDark: c['--skin-bg-main-dark'] || '#0f172a',
            colorBgCardDark: c['--skin-bg-card-dark'] || '#1e293b',
            colorTextMainDark: c['--skin-text-main-dark'] || '#f8fafc',
            colorTextMutedDark: c['--skin-text-muted-dark'] || '#94a3b8',
            colorBorderColorDark: c['--skin-border-color-dark'] || 'rgba(255, 255, 255, 0.05)',
            fontHeading: fm.heading || 'Barlow Condensed',
            fontBody: fm.body || 'DM Sans',
            fontModule: fm.nav || 'DM Sans',
            radiusSm: t['--skin-radius-sm'] || '0.25rem',
            radiusMd: t['--skin-radius-md'] || '0.5rem',
            radiusLg: t['--skin-radius-lg'] || '0.75rem',
            radiusXl: t['--skin-radius-xl'] || '1.5rem',
            shadowCard: t['--skin-shadow-card'] || '0 10px 25px rgba(0,0,0,0.1)',
            shadowModal: t['--skin-shadow-modal'] || '0 20px 25px -5px rgba(0,0,0,0.2)',
        };

        this.currentLogoUrl = snap.logo_url || null;
        this.pendingLogoFile = null;
        const logoPreview = document.getElementById('logoPreview');
        if (logoPreview) {
            if (snap.logo_url) this._setPreviewImage(logoPreview, snap.logo_url);
            else this._resetPreviewDefault(logoPreview);
        }

        this.customFonts = snap.customFonts || (fm.custom || []).map(fo => ({ name: fo.name, url: fo.url, format: fo.format }));
        this._populateFontDropdowns();

        if (window.skinLoader) {
            window.skinLoader.resetToDefaults();
        }
        this.previewSkin();
    }

    _hasFormChanges() {
        const snap = this._originalSnapshot || this._currentSnapshot;
        if (!snap) return false;
        const s = snap;
        const c = s.colors || {};
        const fm = s.fonts || {};
        const t = s.tokens || {};
        const f = this.form;

        return (
            f.name !== (s.name || '') ||
            f.company_name !== (s.company_name || '') ||
            this.copyrightText !== (s.copyright_text || '') ||
            f.layout_mode !== (s.layout_mode || 'topbar') ||
            f.colorPrimary !== (c['--skin-primary'] || '#00c2e0') ||
            f.colorDanger !== (c['--skin-danger'] || '#ef4444') ||
            f.colorSuccess !== (c['--skin-success'] || '#10b981') ||
            f.colorWarning !== (c['--skin-warning'] || '#f59e0b') ||
            f.colorBgMain !== (c['--skin-bg-main'] || '#f8fafc') ||
            f.colorBgCard !== (c['--skin-bg-card'] || '#ffffff') ||
            f.colorPrimaryHover !== (c['--skin-primary-hover'] || '#00a8c4') ||
            f.colorTextMain !== (c['--skin-text-main'] || '#1e293b') ||
            f.colorTextMuted !== (c['--skin-text-muted'] || '#64748b') ||
            f.colorBorderColor !== (c['--skin-border-color'] || '#e2e8f0') ||
            f.colorFocusRing !== (c['--skin-focus-ring'] || 'rgba(0, 194, 224, 0.35)') ||
            f.colorBgMainDark !== (c['--skin-bg-main-dark'] || '#0f172a') ||
            f.colorBgCardDark !== (c['--skin-bg-card-dark'] || '#1e293b') ||
            f.colorTextMainDark !== (c['--skin-text-main-dark'] || '#f8fafc') ||
            f.colorTextMutedDark !== (c['--skin-text-muted-dark'] || '#94a3b8') ||
            f.colorBorderColorDark !== (c['--skin-border-color-dark'] || 'rgba(255, 255, 255, 0.05)') ||
            f.fontHeading !== (fm.heading || 'Barlow Condensed') ||
            f.fontBody !== (fm.body || 'DM Sans') ||
            f.fontModule !== (fm.nav || 'DM Sans') ||
            f.radiusMd !== (t['--skin-radius-md'] || '0.5rem') ||
            f.radiusLg !== (t['--skin-radius-lg'] || '0.75rem') ||
            f.radiusSm !== (t['--skin-radius-sm'] || '0.25rem') ||
            f.radiusXl !== (t['--skin-radius-xl'] || '1.5rem') ||
            f.shadowCard !== (t['--skin-shadow-card'] || '0 10px 25px rgba(0,0,0,0.1)') ||
            f.shadowModal !== (t['--skin-shadow-modal'] || '0 20px 25px -5px rgba(0,0,0,0.2)')
        );
    }

    resetPreview() {
        const snap = this._originalSnapshot || this._currentSnapshot;
        if (snap) {
            this._applySnapshot(snap);
        } else {
            this._applySnapshot({
                name: '',
                company_name: '',
                copyright_text: '',
                layout_mode: 'topbar',
                logo_url: null,
                colors: {},
                fonts: { heading: 'Barlow Condensed', body: 'DM Sans', nav: 'DM Sans', custom: [] },
                tokens: {},
                customFonts: [],
            });
        }
    }

    generateDarkMode() {
        // Simple dark mode generation algorithm
        const lightColors = {
            '--skin-bg-main': this.form.colorBgMain,
            '--skin-bg-card': this.form.colorBgCard,
            '--skin-text-main': this.form.colorTextMain,
            '--skin-text-muted': this.form.colorTextMuted,
            '--skin-border-color': this.form.colorBorderColor,
        };

        const darkColors = {};
        for (const [key, value] of Object.entries(lightColors)) {
            if (this.isValidHex(value)) {
                const luminance = this.getLuminance(value);
                if (luminance > 0.5) {
                    // Light color -> make dark
                    darkColors[key + '-dark'] = this.invertColor(value, 0.15);
                } else {
                    // Dark color -> make light
                    darkColors[key + '-dark'] = this.invertColor(value, 0.85);
                }
            }
        }

        // Apply to form
        if (darkColors['--skin-bg-main-dark']) {
            this.form.colorBgMainDark = darkColors['--skin-bg-main-dark'];
        }
        if (darkColors['--skin-bg-card-dark']) {
            this.form.colorBgCardDark = darkColors['--skin-bg-card-dark'];
        }
        if (darkColors['--skin-text-main-dark']) {
            this.form.colorTextMainDark = darkColors['--skin-text-main-dark'];
        }
        if (darkColors['--skin-text-muted-dark']) {
            this.form.colorTextMutedDark = darkColors['--skin-text-muted-dark'];
        }
        if (darkColors['--skin-border-color-dark']) {
            this.form.colorBorderColorDark = darkColors['--skin-border-color-dark'];
        }

        this.previewSkin();
    }

    getLuminance(hex) {
        const rgb = this.hexToRgb(hex);
        if (!rgb) return 0.5;
        const [r, g, b] = [rgb.r, rgb.g, rgb.b].map(c => {
            c /= 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    hexToRgb(hex) {
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16)
        } : null;
    }

    invertColor(hex, targetLuminance) {
        const rgb = this.hexToRgb(hex);
        if (!rgb) return hex;
        const r = Math.round(255 * targetLuminance);
        const g = Math.round(255 * targetLuminance);
        const b = Math.round(255 * targetLuminance);
        return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    }

    handleLogoUpload(e) {
        const file = e.target.files[0];
        if (!file) return;

        const preview = document.getElementById('logoPreview');
        if (preview) {
            const reader = new FileReader();
            reader.onload = (event) => {
                preview.innerHTML = `<img src="${event.target.result}" alt="Logo preview">`;
            };
            reader.readAsDataURL(file);
        }

        this.pendingLogoFile = file;

        // Upload to API if editing
        if (this.editingSkinId) {
            this.uploadLogo(file, this.editingSkinId);
        }
    }

    async uploadLogo(file, skinId) {
        const id = skinId || this.editingSkinId;
        if (!id) return;

        try {
            const formData = new FormData();
            formData.append('file', file);

            const result = await window.grindx.api.post(
                `/themes/${id}/logo`, formData, { rawBody: true }
            );
            this.currentLogoUrl = result.logo_url || '';
            this.pendingLogoFile = null;

            const preview = document.getElementById('logoPreview');
            if (preview && this.currentLogoUrl) {
                this._setPreviewImage(preview, this.currentLogoUrl);
            }
        } catch (e) {
            console.error('Erro ao fazer upload do logo:', e);
            this.toastError(e);
        }
    }

    _setPreviewImage(previewEl, logoUrl) {
        previewEl.innerHTML = '';
        const img = document.createElement('img');
        const fullUrl = window.skinLoader?._resolveUrl(logoUrl) || logoUrl;
        img.src = fullUrl;
        img.alt = 'Logo preview';
        img.onerror = () => {
            this._resetPreviewDefault(previewEl);
        };
        previewEl.appendChild(img);
    }

    _resetPreviewDefault(previewEl) {
        previewEl.innerHTML = '<i class="fas fa-cloud-upload-alt"></i><span>Arraste um arquivo ou clique para selecionar</span>';
    }

    openTemplatePicker() {
        this.templateOpen = true;
    }

    closeTemplatePicker() {
        this.templateOpen = false;
    }

    selectTemplate(slug) {
        const template = this.templates.find(t => t.slug === slug);
        if (!template) return;

        // Create theme from template via API
        this.createThemeFromTemplate(slug, template.name);
        this.closeTemplatePicker();
    }

    async createThemeFromTemplate(slug, templateName) {
        try {
            await window.grindx.api.post('/themes/from-template', {
                template_slug: slug,
                name: templateName,
            });

            await this.loadSkins();
            alert(`Skin "${templateName}" criada com sucesso!`);
        } catch (e) {
            console.error('Erro ao criar tema do template:', e);
            alert(e.message);
        }
    }

    resetForm() {
        this._currentSnapshot = null;
        this._originalSnapshot = null;
        this.currentLogoUrl = null;
        this.pendingLogoFile = null;
        this.customFonts = [];
        this.resetPreview();
        this._populateFontDropdowns();
        document.getElementById('customFontFile').value = '';
        const fontPreview = document.getElementById('fontUploadPreview');
        if (fontPreview) {
            fontPreview.innerHTML = '<i class="fas fa-file-archive"></i><span>Clique para selecionar um arquivo ZIP</span>';
        }
        const statusEl = document.getElementById('fontImportStatus');
        if (statusEl) statusEl.innerHTML = '';
    }

    openModal() {
        this.modalOpen = true;
    }

    closeModal() {
        this.modalOpen = false;
    }
}

document.addEventListener('alpine:init', () => {
    Alpine.data('xAdminSkins', () => new AdminSkinsController());
});
