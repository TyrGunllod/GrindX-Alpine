'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'shared', 'baseController.js'), 'utf8');

function loadBaseController(win) {
    new Function('window', SOURCE)(win);
    return win.grindx.controllers.BaseController;
}

test('token reflete o token atual, não um snapshot do construtor', () => {
    let current = 'a1';
    const win = { grindx: { session: { getToken: () => current } } };
    const BaseController = loadBaseController(win);
    const controller = new BaseController();

    assert.equal(controller.token, 'a1');

    current = 'a2';
    assert.equal(controller.token, 'a2');
});

test('ponte: window.grindx.controllers.BaseController permanece registrado (compartilhamento de classe sem module system)', () => {
    const win = { grindx: { session: { getToken: () => 'x' } } };
    const BaseController = loadBaseController(win);
    assert.equal(typeof BaseController, 'function');
    assert.equal(win.grindx.controllers.BaseController, BaseController);
});
