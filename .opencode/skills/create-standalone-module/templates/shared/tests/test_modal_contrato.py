"""Contrato dos modais e do padrão Alpine CSP.

O botão de fechar (X) do cabeçalho, o `Escape` e o clique no overlay descartam o
formulário preenchido sem aviso. O padrão é: cabeçalho só com o título, rodapé com
`Cancelar` e `Salvar`, e o modal só some no cancelar ou quando o envio dá certo.

Além disso, o padrão Alpine CSP (lições da migração, spec 2026-12-16) é guardado
aqui: registro via `alpine:init`, sem bootstrap imperativo, sem `innerHTML` com
atributos `x-*`, sem handlers inline, sem `x-html`, sem arrow functions em
atributo, `x-data` sempre nomeado e `x-cloak` no container.
"""

import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[4]
TELAS = sorted((RAIZ / "frontend").glob("*/index.html"))
SCRIPTS = sorted((RAIZ / "frontend").glob("*/script.js"))
ABERTURA_MODAL = '<div class="modal-overlay"'


def blocos_de_modal(html: str) -> list[str]:
    """De `<div class="modal-overlay"` até o `<footer>`, para checar os atributos."""
    blocos = []
    for trecho in html.split(ABERTURA_MODAL)[1:]:
        corte = trecho.find('<footer class="modal-footer')
        blocos.append(trecho if corte == -1 else trecho[:corte])
    return blocos


class TestModais:
    def test_existe_aba_com_modal(self):
        assert TELAS, "nenhuma aba em frontend/*/index.html"

    def test_modais_tem_aria(self):
        for tela in TELAS:
            for bloco in blocos_de_modal(tela.read_text(encoding="utf-8")):
                assert 'role="dialog"' in bloco, tela
                assert 'aria-modal="true"' in bloco, tela
                assert "aria-labelledby" in bloco, tela

    def test_nenhum_modal_tem_botao_de_fechar(self):
        for tela in TELAS:
            html = tela.read_text(encoding="utf-8")
            quantos = html.count(ABERTURA_MODAL)

            assert 'aria-label="Fechar"' not in html, tela
            assert "&times;" not in html, tela
            assert "close-modal" not in html, tela
            # `data-fechar` fica só no Cancelar: no máximo um por modal
            assert html.count("data-fechar=") <= quantos, tela

    def test_rodape_tem_cancelar_e_salvar(self):
        for tela in TELAS:
            html = tela.read_text(encoding="utf-8")
            quantos = html.count(ABERTURA_MODAL)

            assert html.count(">Cancelar</button>") >= quantos, tela
            assert html.count(">Salvar</button>") >= quantos, tela


class TestAlpineCsp:
    """Guard do padrão Alpine CSP — lições da migração (spec 2026-12-16)."""

    def test_existe_script_por_aba(self):
        assert SCRIPTS, "nenhum script em frontend/*/script.js"
        assert len(SCRIPTS) == len(TELAS), "cada aba precisa de script.js"

    def test_scripts_registram_via_alpine_init(self):
        for script in SCRIPTS:
            js = script.read_text(encoding="utf-8")
            assert "alpine:init" in js, script
            assert "Alpine.data(" in js, script
            assert "DOMContentLoaded" not in js, script
            assert "this.init()" not in js, script  # init duplo: o Alpine chama init() sozinho

    def test_sem_x_em_string_js(self):
        # atributos x-* em string JS não hidratam (Alpine não vê nós criados depois)
        padrao = re.compile(r"`[^`]*x-(data|for|text|show|if|model|on:)")
        for script in SCRIPTS:
            js = script.read_text(encoding="utf-8")
            assert not padrao.search(js), script

    def test_html_sem_handlers_inline_nem_x_html(self):
        for tela in TELAS:
            html = tela.read_text(encoding="utf-8")
            assert "x-html" not in html, tela
            assert "=>" not in html, tela  # arrow function em atributo — bloqueado no build CSP
            assert not re.search(r"\son[a-z]+\s*=", html, re.I), tela  # onclick etc.
            assert 'x-data="' in html, tela  # x-data sempre nomeado
            assert "x-cloak" in html, tela
