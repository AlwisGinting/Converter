create table if not exists public.conversion_histories (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  original_filename text not null,
  document_title text not null,
  columns_layout text not null check (columns_layout in ('1', '2')),
  paper_size text not null check (paper_size in ('A4', 'F4')),
  docx_url text,
  gdocs_url text,
  pdf_url text,
  total_pg integer not null default 0 check (total_pg >= 0),
  total_essay integer not null default 0 check (total_essay >= 0),
  status text not null default 'success'
);

create index if not exists conversion_histories_created_at_idx
  on public.conversion_histories (created_at desc);

alter table public.conversion_histories enable row level security;

revoke all on public.conversion_histories from anon, authenticated;
grant all on public.conversion_histories to service_role;

-- Papan jadwal wawancara: dibaca publik hanya lewat token acak di server
-- (service role); RLS aktif tanpa policy publik.
create table if not exists public.interview_boards (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  title text not null default 'Jadwal Wawancara',
  owner_email text not null,
  entries jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.interview_boards enable row level security;
