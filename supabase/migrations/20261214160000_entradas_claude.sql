-- Caixa de entrada do Claude: reservas/vendas geradas no Claude (cartão de embarque)
-- ficam aqui até o Kennedy lançar no formulário de Vendas do sistema.
-- Tabela nova. Não altera dados_app nem nenhuma outra tabela.
create table if not exists public.entradas_claude (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    tipo text not null default 'venda' check (tipo in ('venda')),
    chave text not null check (length(trim(chave)) > 0),
    dados jsonb not null check (jsonb_typeof(dados) = 'object'),
    status text not null default 'pendente' check (status in ('pendente', 'lancada', 'descartada')),
    venda_id text,
    criado_em timestamptz not null default now(),
    atualizado_em timestamptz not null default now(),
    constraint entradas_claude_chave_unica unique (user_id, tipo, chave)
);

comment on table public.entradas_claude is
    'Caixa de entrada do Claude. O Claude insere (service role); o sistema só lê e marca como lançada ou descartada.';

create index if not exists entradas_claude_pendentes_idx
    on public.entradas_claude (user_id, status, criado_em);

alter table public.entradas_claude enable row level security;

revoke all on table public.entradas_claude from anon, authenticated;
grant select on table public.entradas_claude to authenticated;
-- O painel só pode mudar a situação da entrada, nunca os dados vindos do Claude.
grant update (status, venda_id, atualizado_em) on table public.entradas_claude to authenticated;

create policy "entradas_claude_select_proprio"
on public.entradas_claude for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "entradas_claude_update_proprio"
on public.entradas_claude for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
