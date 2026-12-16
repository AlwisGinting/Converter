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
-- Link Zoom/meeting default papan; slot dapat menimpa lewat entries[].linkMeeting.
-- Undangan email per slot: entries[].email, emailStatus, emailSentAt, emailError.
alter table public.interview_boards add column if not exists default_meeting_link text not null default '';

-- Data siswa bimbel Star Ed: hanya pemilik (owner_email) lewat API server
-- service role; RLS aktif tanpa policy publik.
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  nama text not null,
  kelas text not null default '',
  program text not null default '',
  sekolah text not null default '',
  nama_orang_tua text not null default '',
  telepon_orang_tua text not null default '',
  telepon_siswa text not null default '',
  email text not null default '',
  alamat text not null default '',
  status text not null default 'Aktif',
  catatan text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists students_owner_idx on public.students (owner_email, kelas, nama);
alter table public.students enable row level security;
revoke all on public.students from anon, authenticated;
grant all on public.students to service_role;

-- Presensi Star Ed: satu baris per siswa per pertemuan; hanya pemilik
-- (owner_email) lewat API server service role; RLS aktif tanpa policy publik.
create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  student_id uuid references public.students(id) on delete cascade,
  nama text not null default '',
  kelas text not null default '',
  program text not null default '',
  tanggal date not null,
  pertemuan text not null default '',
  mapel text not null default '',
  status text not null default 'Hadir' check (status in ('Hadir','Izin','Sakit','Alpa')),
  catatan text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_email, student_id, tanggal, pertemuan)
);
create index if not exists attendance_owner_idx on public.attendance_records (owner_email, tanggal desc, kelas);
alter table public.attendance_records enable row level security;
revoke all on public.attendance_records from anon, authenticated;
grant all on public.attendance_records to service_role;

-- Papan jadwal kelas mingguan: dibaca publik hanya lewat token acak di
-- server (service role); RLS aktif tanpa policy publik.
create table if not exists public.class_schedule_boards (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  title text not null default 'Jadwal Kelas Star Ed',
  owner_email text not null,
  entries jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.class_schedule_boards enable row level security;
revoke all on public.class_schedule_boards from anon, authenticated;
grant all on public.class_schedule_boards to service_role;

-- Pembayaran SPP Star Ed: tagihan per siswa per bulan; hanya pemilik lewat
-- API server service role; RLS aktif tanpa policy publik.
create table if not exists public.spp_payments (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  student_id uuid references public.students(id) on delete cascade,
  nama text not null default '',
  kelas text not null default '',
  program text not null default '',
  bulan text not null check (bulan ~ '^[0-9]{4}-[0-9]{2}$'),
  nominal bigint not null default 0 check (nominal >= 0),
  dibayar bigint not null default 0 check (dibayar >= 0),
  status text not null default 'Belum' check (status in ('Belum','Sebagian','Lunas')),
  tanggal_bayar date,
  metode text not null default '',
  catatan text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_email, student_id, bulan)
);
create index if not exists spp_owner_idx on public.spp_payments (owner_email, bulan desc, kelas);
alter table public.spp_payments enable row level security;
revoke all on public.spp_payments from anon, authenticated;
grant all on public.spp_payments to service_role;

-- Try out & hasil Star Ed.
create table if not exists public.tryouts (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  title text not null,
  mapel text not null default '',
  kelas text not null default '',
  program text not null default '',
  tanggal date,
  sumber text not null default '',
  total_soal integer not null default 0 check (total_soal >= 0),
  catatan text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.tryout_scores (
  id uuid primary key default gen_random_uuid(),
  owner_email text not null,
  tryout_id uuid not null references public.tryouts(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  nama text not null default '',
  kelas text not null default '',
  skor numeric not null default 0 check (skor >= 0 and skor <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tryout_id, student_id)
);
create index if not exists tryouts_owner_idx on public.tryouts (owner_email, tanggal desc);
create index if not exists tryout_scores_idx on public.tryout_scores (owner_email, tryout_id, skor desc);
alter table public.tryouts enable row level security;
alter table public.tryout_scores enable row level security;
revoke all on public.tryouts from anon, authenticated;
revoke all on public.tryout_scores from anon, authenticated;
grant all on public.tryouts to service_role;
grant all on public.tryout_scores to service_role;

-- Papan materi & tugas per kelas: publik hanya lewat token acak di server.
create table if not exists public.material_boards (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  title text not null default 'Materi & Tugas Star Ed',
  kelas text not null default '',
  program text not null default '',
  owner_email text not null,
  entries jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.material_boards enable row level security;
revoke all on public.material_boards from anon, authenticated;
grant all on public.material_boards to service_role;

-- Pendaftaran siswa baru: form publik bertoken hanya bisa insert lewat API
-- server; admin membaca/mengelola lewat API terautentikasi pemilik.
create table if not exists public.registration_forms (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  title text not null default 'Pendaftaran Siswa Baru Star Ed',
  description text not null default '',
  owner_email text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.registrations (
  id uuid primary key default gen_random_uuid(),
  form_id uuid references public.registration_forms(id) on delete set null,
  owner_email text not null,
  nama text not null,
  kelas_tujuan text not null default '',
  program text not null default '',
  sekolah text not null default '',
  nama_orang_tua text not null default '',
  telepon_orang_tua text not null default '',
  telepon_siswa text not null default '',
  email text not null default '',
  alamat text not null default '',
  catatan text not null default '',
  status text not null default 'Baru' check (status in ('Baru','Dihubungi','Wawancara','Diterima','Ditolak')),
  student_id uuid references public.students(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists registrations_owner_idx on public.registrations (owner_email, status, created_at desc);
alter table public.registration_forms enable row level security;
alter table public.registrations enable row level security;
revoke all on public.registration_forms from anon, authenticated;
revoke all on public.registrations from anon, authenticated;
grant all on public.registration_forms to service_role;
grant all on public.registrations to service_role;

-- Sinkronisasi antar perangkat: Bank Soal, template, rekap nilai, kunci paket.
-- Satu baris JSON per pemilik per kunci; RLS aktif tanpa policy publik,
-- akses hanya pemilik (owner_email) lewat API server service role.
create table if not exists public.user_workspace_data (
  owner_email text not null,
  key text not null check (key in ('bank-soal','templates','koreksi','kunci-paket')),
  data jsonb not null default 'null'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_email, key)
);
alter table public.user_workspace_data enable row level security;
revoke all on public.user_workspace_data from anon, authenticated;
grant all on public.user_workspace_data to service_role;
