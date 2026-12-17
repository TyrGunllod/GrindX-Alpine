'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { MIGRATED, assertModulePattern } = require('./helpers/alpineModule.js');

test('todos os módulos migrados na Fase 2 seguem o padrão Alpine CSP', () => {
    assert.ok(MIGRATED.length >= 0, 'lista MIGRATED existe');
    for (const entry of MIGRATED) {
        assertModulePattern(entry);
    }
});

test('home é estática por design — nenhum binding Alpine', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const html = fs.readFileSync(path.join(__dirname, '..', 'modules', 'home', 'index.html'), 'utf8');
    assert.ok(!html.includes('x-data'), 'home é estática — não deve ter controller');
    assert.ok(!html.includes('alpine-csp'), 'home não precisa carregar o Alpine');
});
