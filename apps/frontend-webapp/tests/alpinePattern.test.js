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
