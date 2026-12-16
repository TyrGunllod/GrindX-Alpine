/**
 * Shared API service.
 */

(function initApiService(globalScope) {
    // Escapa dados da API antes de qualquer innerHTML (XSS stored)
    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        })[c]);
    }
    function createApiService(win) {
        const resolveUrl = (url) => {
            return url.startsWith('/') ? win.location.origin + url : url;
        };

        const getBaseUrl = () => {
            if (win.GRINDX_CONFIG?.API_BASE_URL) {
                return resolveUrl(win.GRINDX_CONFIG.API_BASE_URL);
            }
            if (win.grindx?.config?.API_BASE_URL) {
                return resolveUrl(win.grindx.config.API_BASE_URL);
            }
            const hostname = win.location.hostname;
            const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
            return isLocal ? `http://${hostname}:8002/v1` : `/v1`;
        };

        function buildApiUrl(endpoint, params = {}) {
            const baseUrl = getBaseUrl();
            const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
            const url = new URL(`${baseUrl}${normalizedEndpoint}`);
            const searchParams = new URLSearchParams();

            Object.entries(params).forEach(([key, value]) => {
                if (value !== undefined && value !== null && value !== '') {
                    searchParams.set(key, value);
                }
            });

            url.search = searchParams.toString();
            return url.toString();
        }

        function authHeaders() {
            const token = win.grindx?.session?.getToken();
            return token ? { Authorization: `Bearer ${token}` } : {};
        }

        function handleAuthFailure() {
            win.grindx.session.clear();
            try {
                const doc = win.top.document;
                const toast = doc.createElement('div');
                toast.className = 'toast toast-error';
                toast.textContent = 'Sessão expirada. Você será redirecionado.';
                toast.style.cssText = 'position:fixed;top:20px;right:20px;z-index:99999;padding:16px 24px;border-radius:8px;background:var(--skin-danger,#dc2626);color:#fff;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.2);animation:fadeIn 0.3s';
                doc.body.appendChild(toast);
                setTimeout(() => { win.top.location.href = 'index.html'; }, 2000);
            } catch (e) {
                win.location.href = 'index.html';
            }
            throw new Error('Sessão expirada. Faça login novamente.');
        }

        async function doRefresh() {
            const refreshToken = win.grindx?.session?.getRefreshToken?.();
            if (!refreshToken) return false;

            const response = await win.fetch(buildApiUrl('/auth/refresh'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token: refreshToken }),
            });
            if (!response.ok) {
                if (response.status === 401 || response.status === 403) return false;
                throw new Error('Falha ao renovar a sessão');
            }

            const data = await response.json();
            if (win.grindx?.session?.getRefreshToken?.() !== refreshToken) return false;
            win.grindx.session.setTokens({
                accessToken: data.access_token,
                refreshToken: data.refresh_token
            });
            return true;
        }

        let refreshPromise = null;

        function refreshTokens() {
            if (!refreshPromise) {
                refreshPromise = doRefresh().finally(() => {
                    refreshPromise = null;
                });
            }
            return refreshPromise;
        }

        async function parseResponse(response, parseMode = 'json') {
            // Handle 204 No Content - no body expected
            if (response.status === 204) {
                if (!response.ok) {
                    throw new Error('Erro na requisição');
                }
                return null;
            }

            if (parseMode === 'blob' || parseMode === 'text') {
                if (!response.ok) {
                    // Erro de API: lê a mensagem antes de devolver o arquivo
                    const raw = await response.text();
                    let payload = raw;
                    try { payload = JSON.parse(raw); } catch (_) {}
                    let message = payload?.message || payload?.detail || payload || 'Erro na requisição';
                    if (Array.isArray(payload?.detail)) {
                        message = payload.detail.map((d) => d?.msg).filter(Boolean).join('; ') || 'Erro de validação';
                    }
                    throw new Error(message);
                }
                return parseMode === 'blob' ? response.blob() : response.text();
            }

            const contentType = response.headers.get('content-type') || '';
            const hasJson = contentType.includes('application/json');
            const payload = hasJson ? await response.json() : await response.text();

            if (!response.ok) {
                let message = payload?.message || payload?.detail || payload || 'Erro na requisição';
                // 422 do FastAPI: detail é lista de erros por campo
                if (Array.isArray(payload?.detail)) {
                    message = payload.detail
                        .map((d) => d?.msg)
                        .filter(Boolean)
                        .join('; ') || 'Erro de validação';
                }
                throw new Error(message);
            }

            return payload || null;
        }

        async function request(endpoint, options = {}) {
            const {
                method = 'GET',
                params = {},
                data,
                auth = true,
                headers = {},
                rawBody = false,
                parse = 'json',
            } = options;
            const requestHeaders = {
                ...(auth ? authHeaders() : {}),
                ...headers
            };
            const fetchOptions = { method, headers: requestHeaders };

            if (data !== undefined) {
                if (rawBody) {
                    // FormData etc.: body cru, o browser define o boundary
                    fetchOptions.body = data;
                } else {
                    requestHeaders['Content-Type'] = requestHeaders['Content-Type'] || 'application/json';
                    fetchOptions.body = JSON.stringify(data);
                }
            }

            const response = await win.fetch(buildApiUrl(endpoint, params), fetchOptions);

            if (response.status === 401) {
                if (endpoint === '/auth/token' || endpoint === '/auth/refresh') {
                    return parseResponse(response);
                }
                // 401 sem token = visitante anônimo (tela de login): erro normal,
                // sem clear/redirect — senão a própria index.html entra em loop.
                if (!requestHeaders.Authorization) {
                    return parseResponse(response);
                }
                if (options._retried || !(await refreshTokens())) {
                    return handleAuthFailure();
                }
                return request(endpoint, { ...options, _retried: true });
            }

            return parseResponse(response, parse);
        }

        return {
            buildApiUrl,
            request,
            get: (endpoint, params = {}, options = {}) => request(endpoint, { ...options, method: 'GET', params }),
            post: (endpoint, data, options = {}) => request(endpoint, { ...options, method: 'POST', data }),
            put: (endpoint, data, options = {}) => request(endpoint, { ...options, method: 'PUT', data }),
            patch: (endpoint, data, options = {}) => request(endpoint, { ...options, method: 'PATCH', data }),
            delete: (endpoint, options = {}) => request(endpoint, { ...options, method: 'DELETE' })
        };
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { createApiService, escapeHtml };
    }

    if (globalScope && globalScope.document) {
        globalScope.grindx = globalScope.grindx || {};
        globalScope.grindx.api = createApiService(globalScope);
        globalScope.grindx.ApiService = globalScope.grindx.api;
        globalScope.grindx.escapeHtml = escapeHtml;
    }
})(typeof window !== 'undefined' ? window : null);
