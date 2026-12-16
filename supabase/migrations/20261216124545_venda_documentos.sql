-- Documentos das vendas (cartão de embarque, comprovante, voucher).
-- APLICADA em 16/12/2026 (backup antes: public.backup_dados_app_20261216).
-- Não altera dados_app nem a pasta do atendimento (atendimento-arquivos).

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('venda-documentos', 'venda-documentos', false, 10485760,
        array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif']);

create policy venda_documentos_ler on storage.objects for select to authenticated
  using (bucket_id = 'venda-documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy venda_documentos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'venda-documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy venda_documentos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'venda-documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);

create table public.venda_documentos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  venda_id text,
  localizador text,
  tipo text not null default 'outro' check (tipo in ('cartao','comprovante','voucher','outro')),
  nome text not null check (length(nome) between 1 and 200),
  mime text not null,
  tamanho bigint not null check (tamanho > 0 and tamanho <= 10485760),
  caminho text not null unique,
  origem text not null default 'manual' check (origem in ('manual','claude')),
  criado_em timestamptz not null default now(),
  check (venda_id is not null or localizador is not null),
  check (split_part(caminho, '/', 1) = user_id::text)
);
comment on table public.venda_documentos is 'Documentos anexados às vendas (arquivo na pasta venda-documentos). Ligação pela venda (venda_id) ou pelo localizador.';
create index venda_documentos_venda_idx on public.venda_documentos(user_id, venda_id);
create index venda_documentos_localizador_idx on public.venda_documentos(user_id, localizador);
alter table public.venda_documentos enable row level security;
create policy venda_documentos_dono_ler on public.venda_documentos for select to authenticated using (user_id = (select auth.uid()));
create policy venda_documentos_dono_incluir on public.venda_documentos for insert to authenticated with check (user_id = (select auth.uid()));
create policy venda_documentos_dono_alterar on public.venda_documentos for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy venda_documentos_dono_apagar on public.venda_documentos for delete to authenticated using (user_id = (select auth.uid()));

-- Entrada dos arquivos que o Claude manda (sem acesso pelo site).
create table public.venda_documentos_entrada (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  localizador text not null,
  venda_id text,
  tipo text not null default 'cartao' check (tipo in ('cartao','comprovante','voucher','outro')),
  nome text not null check (length(nome) between 1 and 200),
  mime text not null default 'application/pdf',
  conteudo_base64 text,
  status text not null default 'pendente' check (status in ('pendente','arquivado','erro')),
  erro text,
  documento_id uuid references public.venda_documentos(id) on delete set null,
  criado_em timestamptz not null default now(),
  processado_em timestamptz
);
comment on table public.venda_documentos_entrada is 'Arquivos enviados pelo Claude. A função venda-documentos-entrada move cada um para a pasta venda-documentos e apaga o conteúdo daqui.';
alter table public.venda_documentos_entrada enable row level security;

create table public.venda_documentos_config (
  id int primary key default 1 check (id = 1),
  chave uuid not null default gen_random_uuid()
);
insert into public.venda_documentos_config default values;
alter table public.venda_documentos_config enable row level security;

create or replace function public.venda_documentos_processar()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.venda_documentos_entrada where status = 'pendente') then
    perform net.http_post(
      url := 'https://qryobmqrkzddcvlvgfrp.supabase.co/functions/v1/venda-documentos-entrada',
      headers := jsonb_build_object('Content-Type','application/json',
                                    'x-chave', (select chave::text from public.venda_documentos_config where id = 1)),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000);
  end if;
end $$;
revoke all on function public.venda_documentos_processar() from public, anon, authenticated;

create or replace function public.venda_documentos_entrada_aviso()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.venda_documentos_processar();
  return null;
end $$;
revoke all on function public.venda_documentos_entrada_aviso() from public, anon, authenticated;

create trigger venda_documentos_entrada_aviso
after insert on public.venda_documentos_entrada
for each statement execute function public.venda_documentos_entrada_aviso();

select cron.schedule('venda-documentos-15min', '*/15 * * * *', 'select public.venda_documentos_processar();');
