-- Cópia semanal fora do Supabase (vistoria de 16/12/2026).
-- O plano grátis do Supabase não guarda backup. A função backup-exportar entrega tudo num arquivo
-- e um script no Google Drive do Kennedy busca esse arquivo toda semana.
-- Só leitura: nada aqui altera vendas, clientes ou histórico.
create table if not exists public.backup_config (
  id int primary key default 1 check (id = 1),
  chave uuid not null default gen_random_uuid(),
  criado_em timestamptz not null default now()
);
insert into public.backup_config default values on conflict (id) do nothing;
alter table public.backup_config enable row level security;
revoke all on public.backup_config from public, anon, authenticated;
grant select on public.backup_config to service_role;
comment on table public.backup_config is 'Chave que o script do Google Drive usa para buscar a cópia semanal (função backup-exportar).';

create or replace function public.backup_exportar_banco()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'gerado_em', now(),
    'dados_app', (select coalesce(jsonb_agg(to_jsonb(d)), '[]') from public.dados_app d),
    'entradas_claude', (select coalesce(jsonb_agg(to_jsonb(e)), '[]') from public.entradas_claude e),
    'venda_documentos', (select coalesce(jsonb_agg(to_jsonb(v)), '[]') from public.venda_documentos v),
    'pos_venda_envios', (select coalesce(jsonb_agg(to_jsonb(p)), '[]') from public.pos_venda_envios p),
    'atendimento_recepcao_conversas', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.atendimento_recepcao_conversas x),
    'atendimento_recepcao_identidades', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.atendimento_recepcao_identidades x),
    'atendimento_recepcao_mensagens', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.atendimento_recepcao_mensagens x),
    'historico_baselines', (select coalesce(jsonb_agg(to_jsonb(b)), '[]') from integridade_privado.baselines b),
    'historico_operacoes', (select coalesce(jsonb_agg(to_jsonb(o)), '[]') from integridade_privado.operacoes o),
    'arquivos', (select coalesce(jsonb_agg(jsonb_build_object('pasta', o.bucket_id, 'caminho', o.name,
        'mime', o.metadata->>'mimetype', 'tamanho', (o.metadata->>'size')::bigint)), '[]')
      from storage.objects o where o.bucket_id in ('venda-documentos', 'atendimento-arquivos'))
  );
$$;
revoke all on function public.backup_exportar_banco() from public, anon, authenticated;
grant execute on function public.backup_exportar_banco() to service_role;
