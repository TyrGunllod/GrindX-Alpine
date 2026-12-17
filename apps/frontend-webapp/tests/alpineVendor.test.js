'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ALPINE = path.join(__dirname, '..', 'shared', 'alpine-csp.min.js');
const SW = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

test('alpine-csp.min.js é o build CSP (sem eval/new Function), não uma página de erro', () => {
    const src = fs.readFileSync(ALPINE, 'utf8');
    assert.ok(src.length > 10000, 'arquivo pequeno demais — não é o build completo');
    assert.ok(!src.startsWith('<'), 'parece HTML, não JS');
    assert.ok(!src.includes('new Function('), 'contém new Function — build padrão, não CSP');
    assert.ok(!src.includes('eval('), 'contém eval(');
});

test('sw.js lista o alpine e o CACHE foi bumpado', () => {
    assert.ok(SW.includes("'/shared/alpine-csp.min.js'"));
    assert.ok(SW.includes("const CACHE = 'grindx-v11'"));
    assert.ok(fs.existsSync(ALPINE), 'path do STATIC_ASSETS não existe em disco');
});

test('limpeza Fase 2: components/ removida, LoadingSpinner em shared/, cache v11', () => {
    assert.ok(!SW.includes('/shared/components/'), 'nenhum path de components/ no precache');
    assert.ok(SW.includes("const CACHE = 'grindx-v11'"));
    assert.ok(!fs.existsSync(path.join(__dirname, '..', 'shared', 'components')), 'pasta components/ deve não existir');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'shared', 'LoadingSpinner.js')), 'LoadingSpinner deve estar em shared/');
});
