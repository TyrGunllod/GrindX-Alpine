'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'modules', 'auditoria', 'script.js'), 'utf8');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'modules', 'auditoria', 'index.html'), 'utf8');

test('script.js registra via alpine:init e não bootstra imperativo', () => {
    assert.ok(SCRIPT.includes("Alpine.data('xAuditoria'"));
    assert.ok(SCRIPT.includes('alpine:init'));
    assert.ok(!SCRIPT.includes('DOMContentLoaded'));
    assert.ok(!SCRIPT.includes('this.init()'), 'init duplo — o Alpine chama init() sozinho');
    assert.ok(!SCRIPT.includes('window.grindx.components.DataTable'));
});

test('index.html: x-data nomeado, sem x-html/arrow em template, ordem de scripts', () => {
    assert.ok(HTML.includes('x-data="xAuditoria"'));
    assert.ok(HTML.includes('x-cloak'));
    assert.ok(!HTML.includes('x-html'));
    assert.ok(!HTML.includes('=>'), 'arrow function em atributo — bloqueado no build CSP');
    const order = ['config.js', 'app.js', 'apiService.js', 'baseController.js', 'LoadingSpinner.js', 'script.js', 'alpine-csp.min.js'];
    let last = -1;
    for (const s of order) {
        const i = HTML.indexOf(s);
        assert.ok(i > last, `ordem quebrada em ${s}`);
        last = i;
    }
});

// --- Comportamento do controller (exemplar canônico da Fase 2) ---

function makeController(winOverrides = {}) {
    const SCRIPT2 = fs.readFileSync(path.join(__dirname, '..', 'modules', 'auditoria', 'script.js'), 'utf8');
    const listeners = {};
    const doc = { addEventListener: (ev, fn) => { listeners[ev] = fn; } };
    const win = Object.assign({
        grindx: {
            controllers: { BaseController: class {} },
            api: { get: async () => ({ items: [{ id: 1 }, { id: 2 }], total: 2, total_pages: 1, page: 1 }) },
        },
    }, winOverrides);
    new Function('window', 'document', SCRIPT2)(win, doc);
    let factory;
    globalThis.Alpine = { data: (name, f) => { factory = f; } }; // o listener resolve Alpine como global
    try {
        listeners['alpine:init'](); // dispara o registro e captura a factory
    } finally {
        delete globalThis.Alpine;
    }
    const controller = factory();
    return { controller, win };
}

test('registro: alpine:init entrega factory que produz o controller com estado inicial', () => {
    const { controller } = makeController();
    assert.deepEqual(controller.logs, []);
    assert.equal(controller.logsVazios, true);
});

test('erro no meio da sessão limpa as linhas e mostra a mensagem (não mantém dado obsoleto)', async () => {
    const { controller, win } = makeController();
    await controller.loadLogs();
    assert.equal(controller.logs.length, 2, 'pré-condição: linhas na tela');

    win.grindx.api.get = async () => { throw new Error('boom'); };
    await controller.loadLogs();

    assert.equal(controller.logs.length, 0, 'linhas obsoletas devem sair da tela');
    assert.equal(controller.logsErro, 'Erro ao carregar logs de auditoria.');
    assert.equal(controller.logsVazios, true);
});

test('usuarioLabel: log sem usuário (sistema) mostra —, não #undefined', () => {
    const { controller } = makeController();
    assert.equal(controller.usuarioLabel({ user_id: null }), '—');
    assert.equal(controller.usuarioLabel({}), '—');
    assert.equal(controller.usuarioLabel({ user_id: 5 }), '#5');
    assert.equal(controller.usuarioLabel({ user_id: 5, usuario_username: 'joao' }), 'joao');
});

// --- mensagens (Fase 2): broadcast não fica obsoleto ao trocar de categoria ---

function makeMensagensController(winOverrides = {}) {
    const SCRIPT2 = fs.readFileSync(path.join(__dirname, '..', 'modules', 'mensagens', 'script.js'), 'utf8');
    const listeners = {};
    const doc = { addEventListener: (ev, fn) => { listeners[ev] = fn; } };
    const win = Object.assign({
        grindx: {
            controllers: { BaseController: class {} },
            config: { API_BASE_URL: '' },
            session: { getUserProfile: () => ({ id: 1, role: 'admin' }) },
            api: { get: async () => ({ items: [], total: 0, total_pages: 0, page: 1 }) },
            mensagens: null,
        },
    }, winOverrides);
    new Function('window', 'document', SCRIPT2)(win, doc);
    let factory;
    globalThis.Alpine = { data: (name, f) => { factory = f; } };
    try {
        listeners['alpine:init']();
    } finally {
        delete globalThis.Alpine;
    }
    return { controller: factory(), win };
}

test('mensagens: broadcast desmarca ao trocar para categoria sem permissão', () => {
    const { controller } = makeMensagensController();
    controller.isAdmin = true; // init() seta isso no browser; o harness não roda init
    controller.composeForm.categoria = 'SISTEMA';
    controller.composeForm.broadcast = true;
    controller.onCategoriaChange();
    assert.equal(controller.composeForm.broadcast, true, 'SISTEMA permite broadcast');

    controller.composeForm.categoria = 'DIRETA';
    controller.onCategoriaChange();
    assert.equal(controller.composeForm.broadcast, false, 'DIRETA não permite broadcast — flag não pode ficar obsoleta');
    assert.equal(controller.canBroadcast, false);
});
