'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createApiService, escapeHtml } = require('../shared/apiService.js');

function jsonResponse(status, body) {
    return {
        status,
        ok: status >= 200 && status < 300,
        headers: { get: () => 'application/json' },
        json: async () => body,
        text: async () => JSON.stringify(body),
    };
}

function makeDoc() {
    return {
        createElement: () => ({ className: '', textContent: '', style: {} }),
        body: { appendChild: () => {} },
    };
}

function makeWin({ responses = [], tokens = { access: 'a1', refresh: 'r1' } } = {}) {
    const state = {
        access: tokens.access,
        refresh: tokens.refresh,
        cleared: false,
    };
    const calls = [];
    const win = {
        location: { origin: 'http://localhost:8101', hostname: 'localhost', href: '' },
        top: { document: makeDoc(), location: { href: '' } },
        fetch: async (url, opts) => {
            calls.push({ url, opts });
            return typeof responses[0] === 'function' ? responses[0](url, opts) : responses.shift();
        },
        grindx: {
            config: {},
            session: {
                getToken: () => state.access,
                getRefreshToken: () => state.refresh,
                setTokens: ({ accessToken, refreshToken }) => {
                    state.access = accessToken;
                    state.refresh = refreshToken;
                },
                clear: () => {
                    state.cleared = true;
                    state.access = null;
                    state.refresh = null;
                },
            },
        },
    };
    return { win, state, calls };
}

test('createApiService envia Authorization e devolve o JSON', async () => {
    const { win, calls } = makeWin({ responses: [jsonResponse(200, { ok: true })] });
    const api = createApiService(win);

    const result = await api.get('/usuarios');

    assert.deepEqual(result, { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://localhost:8002/v1/usuarios');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer a1');
});

test('401 ainda limpa a sessão e redireciona', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { win, state } = makeWin({
        responses: [jsonResponse(401, { message: 'nope' })],
        tokens: { access: 'a1', refresh: null },
    });
    const api = createApiService(win);

    await assert.rejects(api.get('/usuarios'), /Sessão expirada/);
    assert.equal(state.cleared, true);

    t.mock.timers.tick(2000);
    assert.equal(win.top.location.href, 'index.html');
});

test('escapeHtml escapa os cinco caracteres perigosos', () => {
    assert.equal(
        escapeHtml('<img src=x onerror="alert(1)">'),
        '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
    );
    assert.equal(escapeHtml("a'b"), 'a&#39;b');
    assert.equal(escapeHtml('a&b'), 'a&amp;b');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(0), '0');
});

test('422 com detail de lista vira mensagem legível', async () => {
    const { win } = makeWin({
        responses: [jsonResponse(422, {
            detail: [{ loc: ['body', 'password'], msg: 'String should have at least 6 characters' }],
        })],
    });
    const api = createApiService(win);
    await assert.rejects(api.post('/usuarios', {}), (err) =>
        err.message.includes('String should have at least 6 characters')
        && !err.message.includes('[object Object]')
    );
});

test('post com rawBody envia FormData sem Content-Type de JSON', async () => {
    const { win, calls } = makeWin({ responses: [jsonResponse(201, { ok: true })] });
    const api = createApiService(win);
    const fd = new FormData();
    fd.append('file', 'x');
    await api.post('/mensagens/1/anexos', fd, { rawBody: true });
    assert.equal(calls[0].opts.body, fd);
    const ct = calls[0].opts.headers['Content-Type'] || '';
    assert.equal(ct.includes('application/json'), false);
});

test('get com parse blob devolve o blob', async () => {
    const blobRes = {
        status: 200,
        ok: true,
        headers: { get: () => 'application/octet-stream' },
        blob: async () => 'BLOB',
    };
    const { win } = makeWin({ responses: [blobRes] });
    const api = createApiService(win);
    assert.equal(await api.get('/mensagens/1/anexos/9', {}, { parse: 'blob' }), 'BLOB');
});

test('parse blob com resposta de erro lança a mensagem da API', async () => {
    const errRes = {
        status: 404,
        ok: false,
        headers: { get: () => 'application/json' },
        blob: async () => 'BLOB-ERRO',
        text: async () => JSON.stringify({ detail: 'Anexo não encontrado' }),
        json: async () => ({ detail: 'Anexo não encontrado' }),
    };
    const { win } = makeWin({ responses: [errRes] });
    const api = createApiService(win);
    await assert.rejects(
        api.get('/mensagens/1/anexos/9', {}, { parse: 'blob' }),
        /Anexo não encontrado/
    );
});

test('401 renova o token e repete a requisição com o token novo', async () => {
    const { win, calls, state } = makeWin({
        responses: [
            jsonResponse(401, { message: 'expirado' }),
            jsonResponse(200, { access_token: 'a2', refresh_token: 'r2' }),
            jsonResponse(200, { dados: 1 }),
        ],
    });
    const api = createApiService(win);

    const result = await api.get('/usuarios', { pagina: 2 });

    assert.deepEqual(result, { dados: 1 });
    assert.equal(calls.length, 3);
    assert.equal(calls[1].url, 'http://localhost:8002/v1/auth/refresh');
    assert.deepEqual(JSON.parse(calls[1].opts.body), { refresh_token: 'r1' });
    assert.equal(calls[2].opts.headers.Authorization, 'Bearer a2');
    assert.equal(calls[2].url, 'http://localhost:8002/v1/usuarios?pagina=2');
    assert.equal(state.access, 'a2');
    assert.equal(state.refresh, 'r2');
    assert.equal(state.cleared, false);
});

test('refresh respondendo 401 limpa a sessão e redireciona', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { win, calls, state } = makeWin({
        responses: [jsonResponse(401, {}), jsonResponse(401, {})],
    });
    const api = createApiService(win);

    await assert.rejects(api.get('/usuarios'), /Sessão expirada/);
    assert.equal(calls.length, 2);
    assert.equal(state.cleared, true);

    t.mock.timers.tick(2000);
    assert.equal(win.top.location.href, 'index.html');
});

test('retry de POST reenvia o body', async () => {
    const { win, calls } = makeWin({
        responses: [
            jsonResponse(401, {}),
            jsonResponse(200, { access_token: 'a2', refresh_token: 'r2' }),
            jsonResponse(200, { ok: true }),
        ],
    });
    const api = createApiService(win);

    await api.post('/usuarios', { nome: 'Ana' });

    assert.equal(calls[2].opts.method, 'POST');
    assert.deepEqual(JSON.parse(calls[2].opts.body), { nome: 'Ana' });
});

test('401 em /auth/token não tenta refresh nem redireciona', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { win, calls, state } = makeWin({
        responses: [jsonResponse(401, { message: 'Credenciais inválidas' })],
    });
    const api = createApiService(win);

    await assert.rejects(api.post('/auth/token', { username: 'x' }, { auth: false }), /Credenciais inválidas/);
    assert.equal(calls.length, 1);
    assert.equal(state.cleared, false);
    assert.equal(win.top.location.href, '');
});

test('sem refresh token vai direto para falha terminal', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { win, calls, state } = makeWin({
        responses: [jsonResponse(401, {})],
        tokens: { access: 'a1', refresh: null },
    });
    const api = createApiService(win);

    await assert.rejects(api.get('/usuarios'), /Sessão expirada/);
    assert.equal(calls.length, 1);
    assert.equal(state.cleared, true);
});

test('retry que também dá 401 não tenta refresh de novo', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { win, calls, state } = makeWin({
        responses: [
            jsonResponse(401, {}),
            jsonResponse(200, { access_token: 'a2', refresh_token: 'r2' }),
            jsonResponse(401, {}),
        ],
    });
    const api = createApiService(win);

    await assert.rejects(api.get('/usuarios'), /Sessão expirada/);
    assert.equal(calls.length, 3);
    assert.equal(state.cleared, true);
});

test('401 concorrentes usam um único refresh', async () => {
    let refreshes = 0;
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
    const { win } = makeWin();
    win.fetch = async (url, opts) => {
        if (url.endsWith('/auth/refresh')) {
            refreshes += 1;
            await refreshGate;
            return jsonResponse(200, { access_token: 'a2', refresh_token: 'r2' });
        }
        if (opts.headers.Authorization === 'Bearer a1') return jsonResponse(401, {});
        return jsonResponse(200, { ok: true });
    };
    const api = createApiService(win);

    const pending = Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    await new Promise((resolve) => setImmediate(resolve)); // deixa os 3 chegarem ao refresh
    releaseRefresh();
    const results = await pending;

    assert.deepEqual(results, [{ ok: true }, { ok: true }, { ok: true }]);
    assert.equal(refreshes, 1);
});

test('erro de rede no refresh preserva a sessão', async () => {
    const { win, state } = makeWin({
        responses: [
            jsonResponse(401, {}),
            () => Promise.reject(new Error('offline')),
        ],
    });
    const api = createApiService(win);

    await assert.rejects(api.get('/usuarios'), /offline/);
    assert.equal(state.cleared, false);
    assert.equal(state.access, 'a1');
});

test('refresh respondendo 500 preserva a sessão', async () => {
    const { win, state } = makeWin({
        responses: [jsonResponse(401, {}), jsonResponse(500, {})],
    });
    const api = createApiService(win);

    await assert.rejects(api.get('/usuarios'), /renovar/);
    assert.equal(state.cleared, false);
    assert.equal(state.access, 'a1');
});

test('refresh em voo não ressuscita sessão encerrada', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { win, state } = makeWin();
    win.fetch = async (url, opts) => {
        if (url.endsWith('/auth/refresh')) {
            await gate;
            return jsonResponse(200, { access_token: 'a2', refresh_token: 'r2' });
        }
        return opts.headers.Authorization === 'Bearer a1'
            ? jsonResponse(401, {})
            : jsonResponse(200, { ok: true });
    };
    const api = createApiService(win);

    const pending = api.get('/usuarios');
    await new Promise((resolve) => setImmediate(resolve)); // refresh em voo
    win.grindx.session.clear();
    release();

    await assert.rejects(pending, /Sessão expirada/);
    assert.equal(state.access, null);
    assert.equal(state.refresh, null);
});

test('401 sem token (anônimo na tela de login) é erro normal — sem clear nem redirect', async () => {
    const { win, state } = makeWin({
        tokens: { access: null, refresh: null },
        responses: [jsonResponse(401, { detail: 'Not authenticated' })],
    });
    const api = createApiService(win);

    await assert.rejects(() => api.get('/themes/active'));
    assert.equal(state.cleared, false, 'sessão não deve ser limpa — não havia sessão');
    assert.equal(win.top.location.href, '', 'não deve redirecionar a tela de login');
});
