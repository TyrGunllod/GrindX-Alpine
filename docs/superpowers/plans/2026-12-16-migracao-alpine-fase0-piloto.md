# Migração Alpine.js — Fase 0 + Piloto (auditoria) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vendor do build CSP do Alpine + infra mínima + migração do módulo `auditoria` como piloto do padrão Alpine, com gate de aprovação visual antes de espalhar para os demais módulos (Fase 2 em plano próprio).

**Architecture:** O build oficial `@alpinejs/csp` (sem `eval`/`new Function`) é vendored como arquivo commitado. O `BaseController` atual já é uma classe ES compatível com `Alpine.data` — a mudança real é por módulo: estado vira propriedades reativas, render imperativo vira template, e o registro passa a ser listener de `alpine:init`. A ponte `window.grindx.controllers` permanece até o fim da Fase 2 (fora deste plano).

**Tech Stack:** Alpine.js 3 (`@alpinejs/csp/dist/cdn.min.js`), vanilla ES classes, `node:test` para testes JS.

**Spec:** `docs/superpowers/specs/2026-12-16-migracao-alpine-design.md`

## Global Constraints

- CSP do nginx **intocada**; containers/nginx estão fora de uso (QA é no dev server).
- Sem npm/build: o Alpine é um arquivo vendored commitado em `apps/frontend-webapp/shared/alpine-csp.min.js`.
- Ordem canônica de scripts por módulo: `config.js → app.js → apiService.js → baseController.js → components/LoadingSpinner.js → script.js → alpine-csp.min.js` — cada módulo mantém o **subconjunto** que usa, nessa ordem relativa (auditoria não usa `inactivity`/`constants`/`validation`).
- `x-html` proibido; expressões CSP-só: sem arrow functions, sem template literals, sem globais (`Math`, `JSON`, `window`), sem atribuição a propriedade aninhada — lógica vira getter/método do controller.
- `x-data` sempre nomeado; `x-cloak` no container raiz.
- Frontend: sempre `var(--…)` para cores/fontes.
- Conventional commits, título em inglês, descrição em português.

## Review Focus

1. **Vendorizar o Alpine padrão por engano** (funciona no dev, quebra na CSP futura) → Task 1, teste nega `new Function`/`eval(` e exige tamanho mínimo.
2. **Ponte `window.grindx.controllers` quebrada** (todos os módulos não migrados param de bootstrar) → Task 2, teste pinando o registro.
3. **Init duplo** (construtor chama `this.init()` E o Alpine chama `init()` de novo) → Task 3, teste nega `this.init()` no script do módulo.
4. **Expressão não-CSP-safe em template** (arrow/nested assignment — o evaluator restrito quebra em runtime, mas o erro pode passar despercebido) → Task 3, teste nega `x-html` e `=>` em atributos; QA visual confere console limpo.
5. **Asset precacheado 404** (`cache.addAll` atômico derruba o SW install) → Task 1, teste confere que o path no `sw.js` existe em disco.

---

### Task 1: Vendor do Alpine CSP + infra (sw.js, core.css)

**Files:**
- Create: `apps/frontend-webapp/shared/alpine-csp.min.js`
- Modify: `apps/frontend-webapp/sw.js:1-30`, `apps/frontend-webapp/shared/core.css`
- Test: `apps/frontend-webapp/tests/alpineVendor.test.js` (novo)

**Interfaces:**
- Produces: `shared/alpine-csp.min.js` (global `Alpine` no browser); entrada `'/shared/alpine-csp.min.js'` no `STATIC_ASSETS` do `sw.js`; `CACHE = 'grindx-v9'`; regra `[x-cloak]` no `core.css`.

- [ ] **Step 1: Escrever o teste que falha**

```js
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
    assert.ok(SW.includes("const CACHE = 'grindx-v9'"));
    assert.ok(fs.existsSync(ALPINE), 'path do STATIC_ASSETS não existe em disco');
});
```

- [ ] **Step 2: Rodar para verificar que falha**

Run: `node --test tests/alpineVendor.test.js` (a partir de `apps/frontend-webapp/`)
Expected: FAIL — arquivo inexistente / CACHE ainda `grindx-v8`.

- [ ] **Step 3: Vendor o build CSP**

Baixar `https://cdn.jsdelivr.net/npm/@alpinejs/csp@3/dist/cdn.min.js` e salvar como
`apps/frontend-webapp/shared/alpine-csp.min.js`. Prefixir o arquivo com uma linha de comentário
registrando a versão resolvida e a URL (ex.: `/* vendored @alpinejs/csp@3.x.y — jsdelivr, 16/12/2026 */`).

- [ ] **Step 4: sw.js e core.css**

`sw.js`: adicionar `'/shared/alpine-csp.min.js'` ao `STATIC_ASSETS` (após `baseController.js`) e bump `const CACHE = 'grindx-v9';`.
`core.css`: adicionar `[x-cloak] { display: none !important; }` junto das regras utilitárias.

- [ ] **Step 5: Rodar o teste para verificar que passa**

Run: `node --test tests/alpineVendor.test.js`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/frontend-webapp/shared/alpine-csp.min.js apps/frontend-webapp/tests/alpineVendor.test.js apps/frontend-webapp/sw.js apps/frontend-webapp/shared/core.css
git commit -m "feat: vendor @alpinejs/csp build and add x-cloak/sw infra

Vendoriza o build CSP do Alpine (~20KB) como arquivo commitado, registra no
precache do service worker (bump grindx-v9) e adiciona a regra [x-cloak].
Sem npm/build; CSP do nginx intacta."
```

---

### Task 2: BaseController — contrato Alpine + ponte pinada

**Files:**
- Modify: `apps/frontend-webapp/shared/baseController.js` (só comentário de contrato)
- Test: `apps/frontend-webapp/tests/baseController.test.js`

**Interfaces:**
- Consumes: nada de tasks anteriores.
- Produces: `window.grindx.controllers.BaseController` **continua registrado** (ponte usada pelos 9 módulos ainda não migrados e pela Task 3 via `extends window.grindx.controllers.BaseController`). Classes estendidas ficam compatíveis com `Alpine.data('x', () => new XController())` — o Alpine chama `init()` automaticamente.

**Nota:** a spec fala em "reescrita", mas o `BaseController` atual já é uma classe ES pura com exatamente os métodos que sobrevivem (`token`, `requireAuth`, toasts, `setBadgeVersao`) — não há amarras para remover. A mudança real de padrão é por módulo (Task 3). Esta task documenta o contrato e pin a ponte com teste para que ninguém a remova antes da Fase 2 acabar.

- [ ] **Step 1: Escrever o teste da ponte (que passa hoje — é regressão)**

Acrescentar ao `baseController.test.js`:

```js
test('ponte: window.grindx.controllers.BaseController permanece registrado até o fim da Fase 2', () => {
    const win = { grindx: { session: { getToken: () => 'x' } } };
    const BaseController = loadBaseController(win);
    assert.equal(typeof BaseController, 'function');
    assert.equal(win.grindx.controllers.BaseController, BaseController);
});
```

- [ ] **Step 2: Rodar os testes da base**

Run: `node --test tests/baseController.test.js`
Expected: PASS (a ponte já existe — o teste pin o contrato; se falhar, a Task 3 não pode começar).

- [ ] **Step 3: Atualizar o comentário de contrato no `baseController.js`**

Trocar o header para declarar o contrato Alpine: classes filhas **não** chamam `this.init()` no
construtor (o Alpine chama `init()` após envolver a instância em proxy reativo); o registro
`window.grindx.controllers` é uma **ponte de transição** que sai na limpeza do fim da Fase 2.

- [ ] **Step 4: Commit**

```bash
git add apps/frontend-webapp/shared/baseController.js apps/frontend-webapp/tests/baseController.test.js
git commit -m "docs: pin BaseController bridge contract for Alpine transition

BaseController já é compatível com Alpine.data; ponte window.grindx.controllers
fica registrada até a limpeza do fim da Fase 2, pinada por teste."
```

---

### Task 3: Piloto — módulo `auditoria` no padrão Alpine CSP

**Files:**
- Modify: `apps/frontend-webapp/modules/auditoria/script.js` (inteiro), `apps/frontend-webapp/modules/auditoria/index.html` (inteiro)
- Test: `apps/frontend-webapp/tests/alpinePattern.test.js` (novo)

**Interfaces:**
- Consumes: `shared/alpine-csp.min.js` (Task 1, global `Alpine`); `window.grindx.controllers.BaseController` (Task 2); `window.grindx.api.get`; `window.grindx.version.get`.
- Produces: componente Alpine `xAuditoria` — exemplar canônico do padrão para a Fase 2 (plano próprio).

- [ ] **Step 1: Escrever o teste do padrão (que falha)**

```js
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
```

- [ ] **Step 2: Rodar para verificar que falha**

Run: `node --test tests/alpinePattern.test.js`
Expected: FAIL — sem `xAuditoria`, com `DOMContentLoaded`, `this.init()` e `DataTable`.

- [ ] **Step 3: Reescrever `script.js`**

Controller (mantém `extends window.grindx.controllers.BaseController`; **sem** `this.init()` no
construtor — o Alpine chama `init()`; `init()` mantém `requireAuth('../../index.html')`,
`setBadgeVersao()` e os loads):

- Estado reativo (antes espalhado em DataTable/paginação): `logs = []`, `sessoes = []`,
  `logsPage = 1`, `sessoesPage = 1`, `logsTotalPages = 0`, `sessoesTotalPages = 0`,
  `logsTotal = 0`, `sessoesTotal = 0`, `logsErro = ''`, `sessoesErro = ''`.
- Getters (CSP-só: lógica de template vira getter): `get logsVazios()`, `get sessoesVazios()`,
  `get logsTotalLabel()` (`` `${this.logsTotal} registro(s)` `` no JS é permitido — template
  literals são proibidos só em **atributos**), `get sessoesTotalLabel()`,
  `get logsPageInfo()` (`'Página ' + this.logsPage + ' de ' + this.logsTotalPages`),
  `get sessoesPageInfo()`.
- Métodos mantidos com corpo intacto: `loadLogs`/`loadSessoes` (agora setam estado:
  `this.logs = data.items || []; this.logsTotalPages = data.total_pages || 0; this.logsTotal = data.total;`
  no catch setam `this.logsErro = 'Erro ao carregar logs de auditoria.'`), `changeLogsPage`/
  `changeSessoesPage`, `formatDate`, `formatDuracao`, `acaoLabel`, `acaoClass`, `motivoLabel`.
- Métodos ajustados para retornar **texto** (o `x-text` escapa sozinho — `escapeHtml` sai):
  `usuarioLabel(item)` → `item.usuario_nome_completo || item.usuario_username || ('#' + item.user_id)`;
  `formatEntidade(l)` → `l.entidade + (l.entidade_id ? ' #' + l.entidade_id : '')`;
  `temCampos(l)` → `l.campos_alterados && l.campos_alterados.length > 0`.
- Fora: `bindEvents`, `renderLogs`/`renderSessoes`/`updatePageInfo`, `formatCampos` (vira
  `x-for` no template), o global `window.auditoriaController`.
- Registro no fim do arquivo:

```js
document.addEventListener('alpine:init', () => {
    Alpine.data('xAuditoria', () => new AuditoriaController());
});
```

- [ ] **Step 4: Reescrever `index.html`**

Container raiz: `<div class="container animate-in" x-data="xAuditoria" x-cloak>`.
Tbody de logs (sessões espelha esta estrutura; markup do estado vazio copiado do
`DataTable.renderEmpty`: `<td colspan="6" class="text-center">`):

```html
<tbody>
    <template x-for="l in logs">
        <tr>
            <td data-label="Data" x-text="formatDate(l.criado_em)"></td>
            <td data-label="Usuário" class="hide-mobile" x-text="usuarioLabel(l)"></td>
            <td data-label="Entidade" x-text="formatEntidade(l)"></td>
            <td data-label="Ação">
                <span class="badge" :class="'badge-' + acaoClass(l.acao)" x-text="acaoLabel(l.acao)"></span>
            </td>
            <td data-label="Campos Alterados">
                <template x-for="c in l.campos_alterados">
                    <span class="campo-badge" x-text="c"></span>
                </template>
                <span x-show="!temCampos(l)">—</span>
            </td>
            <td data-label="IP" class="hide-mobile" x-text="l.ip || '—'"></td>
        </tr>
    </template>
    <template x-if="logsVazios">
        <tr><td colspan="6" class="text-center" x-text="logsErro || 'Nenhum log registrado.'"></td></tr>
    </template>
</tbody>
```

Paginação (ids `logsPrev/logsNext/logsPageInfo/logsTotal` saem — tudo vira binding):

```html
<button class="btn btn-outline" x-on:click="changeLogsPage(-1)" :disabled="logsPage <= 1">…</button>
<span class="audit-page-info" x-text="logsPageInfo"></span>
<button class="btn btn-outline" x-on:click="changeLogsPage(1)" :disabled="logsPage >= logsTotalPages">…</button>
<!-- header: <span class="audit-total" x-text="logsTotalLabel"></span> -->
```

Scripts no fim do body (DataTable.js sai):

```
config.js → app.js → apiService.js → baseController.js → components/LoadingSpinner.js → script.js → alpine-csp.min.js
```

- [ ] **Step 5: Rodar o teste do padrão**

Run: `node --test tests/alpinePattern.test.js`
Expected: PASS

- [ ] **Step 6: Rodar todos os testes JS**

Run: `node --test tests/` (a partir de `apps/frontend-webapp/`)
Expected: PASS — incluindo `baseController`, `apiService`, `inactivity`, `mensagensWidget`, `notificationBridge`, `serverLogout`.

- [ ] **Step 7: Commit**

```bash
git add apps/frontend-webapp/modules/auditoria/ apps/frontend-webapp/tests/alpinePattern.test.js
git commit -m "feat: migrate auditoria module to Alpine CSP pattern (pilot)

Piloto do padrão: estado reativo + templates x-for/x-text/x-show, registro
via alpine:init, sem DataTable/bindEvents/getElementById. x-text escapa por
padrão — escapeHtml sai das células."
```

---

### Task 4: AGENTS.md + QA visual do piloto (gate humano)

**Files:**
- Modify: `AGENTS.md` (linha da ordem de scripts + nota Alpine)

**Interfaces:**
- Consumes: módulo `auditoria` migrado (Task 3), dev servers.

- [ ] **Step 1: Atualizar o AGENTS.md**

Na seção de arquitetura frontend: registrar a ordem canônica nova (`alpine-csp.min.js`
por último), o padrão `Alpine.data` + listener `alpine:init`, a ponte
`window.grindx.controllers` (transição), e as restrições de expressão do build CSP.
Marcar `auditoria` como migrado (demais módulos seguem no padrão antigo até a Fase 2).

- [ ] **Step 2: Subir o ambiente e validar 🧪**

Run: `make dev-frontend` (+ APIs necessárias para login e `/v1/audit/*`), login como admin.
Checklist de QA (a aprovação **é** o gate da Fase 2):
- Console limpo — nenhuma expressão CSP rejeitada pelo evaluator (🧪 item 1 do Review Focus).
- Tabelas logs/sessões renderizam; nomes com caracteres especiais aparecem escapados.
- Paginação: botões desabilitam nos extremos, contadores atualizam.
- Badge de versão no header; estado vazio/erro nas duas tabelas (🧪 reatividade sobre
  instância de classe — getters lendo `window.grindx.session` atrás do proxy).
- Um módulo **não migrado** (ex.: `users`) continua funcionando — ponte intacta.

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md
git commit -m "docs: document Alpine CSP frontend pattern in AGENTS.md

Ordem canônica de scripts com alpine-csp.min.js, padrão Alpine.data e
restrições de expressão do build CSP; auditoria marcado como migrado."
```

- [ ] **Step 4: Gate**

**Fase 2 só começa após aprovação visual explícita.** Aprovado → plano da Fase 2
(todos os módulos + limpeza dos components + ponte) em documento próprio.

---

## Escopo dos próximos planos (fora deste)

- **Fase 2**: migração dos demais módulos (admin-skins → dashboard → structure → users →
  mensagens → admins → profile → importer → configurar-agente → home), limpeza fim-de-fase
  (components/ deletados, LoadingSpinner → `shared/`, ponte removida, `CACHE` → `grindx-v10`).
- **Fase 3**: skill `create-standalone-module` no padrão novo.
- **Fase 4**: testes JS restantes + docs.
