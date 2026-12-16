/**
 * Shared controller base class — contrato Alpine (Fase 0 da migração, ver spec 2026-12-16):
 * - Classes filhas NÃO chamam `this.init()` no construtor: o Alpine chama `init()`
 *   automaticamente depois de envolver a instância em proxy reativo
 *   (registro: `Alpine.data('xModule', () => new XController())` no script.js do módulo,
 *   escutando `alpine:init` antes do alpine-csp.min.js carregar).
 * - O registro `window.grindx.controllers` é uma PONTE DE TRANSIÇÃO: módulos ainda não
 *   migrados (bootstrap em DOMContentLoaded) precisam dela. Sai na limpeza do fim da Fase 2.
 */

(function initBaseController() {
    class BaseController {
        get token() {
            return window.grindx.session.getToken();
        }

        requireAuth(redirectTo = 'index.html') {
            if (this.token) return true;

            window.location.href = redirectTo;
            return false;
        }

        setBadgeVersao() {
            const el = document.getElementById('viz-version');
            if (!el) return;
            window.grindx.version.get((v) => {
                if (v) {
                    el.textContent = v;
                    el.setAttribute('aria-label', `Versão do sistema ${v}`);
                } else {
                    el.style.display = 'none';
                }
            });
        }

        toastSuccess(message) {
            window.grindx.components.LoadingSpinner.toast(message, 'success');
        }

        toastWarning(message) {
            window.grindx.components.LoadingSpinner.toast(message, 'warning');
        }

        toastError(error) {
            window.grindx.components.LoadingSpinner.toast(
                window.grindx.components.LoadingSpinner.toUserMessage(error),
                'error'
            );
        }
    }

    window.grindx = window.grindx || {};
    window.grindx.controllers = {
        ...(window.grindx.controllers || {}),
        BaseController
    };
})();
