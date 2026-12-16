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
