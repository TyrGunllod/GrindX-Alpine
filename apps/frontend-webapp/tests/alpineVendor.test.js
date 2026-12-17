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

test('TODOS os paths do STATIC_ASSETS existem em disco (cache.addAll é atômico — 404 derruba o install)', () => {
    const paths = [...SW.matchAll(/'([^']+)'/g)]
        .map(m => m[1])
        .filter(p => p.startsWith('/') && p !== '/' && !p.includes("'"))
        .filter(p => !p.startsWith('http'));
    assert.ok(paths.length >= 20, 'parse do STATIC_ASSETS capturou menos paths que o esperado');
    for (const p of paths) {
        assert.ok(fs.existsSync(path.join(__dirname, '..', p)), `asset do precache não existe em disco: ${p}`);
    }
});
