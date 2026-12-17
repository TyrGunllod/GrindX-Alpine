'use strict';

/**
 * Helper da Fase 2: carrega um controller de módulo em env fake (mesma técnica
 * do piloto, alpinePattern.test.js) e aplica o guard do padrão Alpine CSP.
 */

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');

/** Módulos migrados na Fase 2 — cada task acrescenta a sua entrada aqui. */
const MIGRATED = [
    { name: 'admin-skins', data: 'xAdminSkins' },
    { name: 'dashboard', scriptPath: 'dashboard.js', htmlPath: 'dashboard.html', data: 'xDashboard' },
    { name: 'structure', data: 'xStructure' },
    { name: 'users', data: 'xUsers' },
    { name: 'mensagens', data: 'xMensagens' },
    { name: 'admins', data: 'xAdmins' },
    { name: 'profile', data: 'xProfile' },
    { name: 'importer', data: 'xImporter' },
    { name: 'configurar-agente', data: 'xAgente' },
];

/**
 * Carrega `modules/<name>/script.js` (ou path explícito), dispara o listener
 * `alpine:init` com um Alpine capturador e devolve a instância do controller.
 */
function loadModuleController({ name, scriptPath, data }, winOverrides = {}) {
    const file = scriptPath || path.join('modules', name, 'script.js');
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const listeners = {};
    const doc = { addEventListener: (ev, fn) => { listeners[ev] = fn; } };
    const win = Object.assign({
        grindx: {
            controllers: { BaseController: class {} },
            config: { API_BASE_URL: '' },
            api: { get: async () => ({ items: [], total: 0, total_pages: 0, page: 1 }) },
        },
    }, winOverrides);
    new Function('window', 'document', src)(win, doc);

    let factory;
    globalThis.Alpine = { data: (compName, f) => { factory = f; } };
    try {
        listeners['alpine:init']();
    } finally {
        delete globalThis.Alpine;
    }
    if (!factory) {
        throw new Error(`${file} não registrou componente via alpine:init`);
    }
    return { controller: factory(), win };
}

/** Guard do padrão: script.js e index.html do módulo seguem o exemplar auditoria. */
function assertModulePattern({ name, scriptPath, htmlPath, data }) {
    const file = scriptPath || path.join('modules', name, 'script.js');
    const htmlFile = htmlPath || path.join('modules', name, 'index.html');
    const script = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, htmlFile), 'utf8');

    // script.js: registro Alpine, zero bootstrap imperativo, zero components
    assert.ok(script.includes(`Alpine.data('${data}'`), `registro ausente: Alpine.data('${data}')`);
    assert.ok(script.includes('alpine:init'));
    assert.ok(!script.includes('DOMContentLoaded'), 'bootstrap imperativo remanescente');
    assert.ok(!script.includes('this.init()'), 'init duplo — o Alpine chama init() sozinho');
    ['DataTable', 'FormField', 'ReusableModal'].forEach((c) => {
        assert.ok(!script.includes(c), `component ainda usado no script: ${c}`);
    });
    // atributos x-* em string JS não hidratam (Alpine não vê nós criados depois)
    assert.ok(
        !/`[^`]*x-(?:data|for|text|show|if|model|on:)/.test(script),
        'x-* dentro de string JS — virar template estático no HTML'
    );

    // index.html: x-data nomeado, x-cloak, sem handlers inline, ordem canônica
    assert.ok(html.includes(`x-data="${data}"`), 'x-data ausente ou com nome errado');
    assert.ok(html.includes('x-cloak'));
    assert.ok(!html.includes('x-html'));
    assert.ok(!html.includes('=>'), 'arrow function em atributo — bloqueado no build CSP');
    assert.ok(!/\son[a-z]+\s*=/i.test(html), 'handler inline (onclick etc.) — usar x-on');
    ['components/DataTable', 'components/FormField', 'components/ReusableModal'].forEach((c) => {
        assert.ok(!html.includes(c), `include remanescente: ${c}`);
    });
    let last = -1;
    for (const s of ['config.js', 'app.js', 'apiService.js', 'baseController.js', 'alpine-csp.min.js']) {
        const i = html.indexOf(s);
        if (i === -1) continue;
        assert.ok(i > last, `ordem de scripts quebrada em ${s}`);
        last = i;
    }
    const scriptTag = html.lastIndexOf('script.js') === -1 ? html.indexOf('dashboard.js') : html.lastIndexOf('script.js');
    assert.ok(scriptTag !== -1 && scriptTag < html.indexOf('alpine-csp.min.js'), 'alpine-csp.min.js deve vir por último');
}

module.exports = { MIGRATED, loadModuleController, assertModulePattern, ROOT };
