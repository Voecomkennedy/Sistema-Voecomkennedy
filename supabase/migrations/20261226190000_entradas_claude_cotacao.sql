-- A caixa de entrada do Claude passa a aceitar também cotações.
-- Só amplia a lista de tipos: nenhuma linha, coluna ou permissão muda, e
-- dados_app não é tocado. O site antigo só lê tipo 'venda' e segue igual.
alter table public.entradas_claude drop constraint entradas_claude_tipo_check;
alter table public.entradas_claude
    add constraint entradas_claude_tipo_check check (tipo in ('venda', 'cotacao'));
