# tensor-curie ローカルSupabaseにシュフト録画用ダミーデータを投入する。
# 本番には一切触れない（API_URL は 127.0.0.1 のローカルのみ許可）。
import json, subprocess, urllib.request, sys, datetime

# 使い方: tensor-curie で `supabase start && supabase db reset` のあと
#   supabase status -o env > /tmp/sb-local.env
#   python3 scripts/seed-shufuto-demo.py /tmp/sb-local.env
# その後 record-demos.mjs のシュフト前提コメントに従って dev サーバーを起動する。
import sys
if len(sys.argv) < 2:
    sys.exit('usage: seed-shufuto-demo.py <supabase status -o env のファイル>')
ENV = sys.argv[1]
env = {}
for line in open(ENV):
    line = line.strip()
    if '=' in line and not line.startswith('#'):
        k, v = line.split('=', 1)
        env[k] = v.strip('"')

API = env['API_URL']
SRK = env['SERVICE_ROLE_KEY']
assert '127.0.0.1' in API or 'localhost' in API, f'refusing non-local API: {API}'


people = [
    ('demo-manager@example.com', '山田', 'manager', None),
    ('demo-staff1@example.com', '佐藤', 'staff', 1100),
    ('demo-staff2@example.com', '鈴木', 'staff', 1050),
    ('demo-staff3@example.com', '高橋', 'staff', 1150),
    ('demo-staff4@example.com', '田中', 'staff', 1100),
    ('demo-staff5@example.com', '伊藤', 'staff', 1200),
]
# GoTrueが非対称署名モードで管理APIのHS256 JWTを拒む→SQLでauth.usersを直接作る（ローカル限定の定石）
uids = {}
auth_sql = []
for i, (email, name, role, rate) in enumerate(people):
    uid = f'33333333-3333-4333-8333-3333333333{i:02d}'
    uids[email] = uid
    auth_sql.append(f'''
INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new)
VALUES ('00000000-0000-0000-0000-000000000000', '{uid}', 'authenticated', 'authenticated', '{email}',
  crypt('demo-pass-1234', gen_salt('bf')), now(),
  '{{"provider":"email","providers":["email"]}}', '{{}}', now(), now(), '', '', '', '');
INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
VALUES (gen_random_uuid(), '{uid}', '{uid}',
  '{{"sub":"{uid}","email":"{email}","email_verified":true}}', 'email', now(), now(), now());''')

ORG = "11111111-1111-4111-8111-111111111111"
sql = ['BEGIN;'] + auth_sql + [f"""
INSERT INTO public.organizations (id, name, invite_code, invite_code_expires_at)
VALUES ('{ORG}', 'カフェ ライラック 由利本荘店', 'DEMO2026', '2027-01-01T00:00:00Z');
"""]
member_ids = {}
for i, (email, name, role, rate) in enumerate(people):
    mid = f'22222222-2222-4222-8222-2222222222{i:02d}'
    member_ids[email] = mid
    rate_sql = 'NULL' if rate is None else str(rate)
    sql.append(
        f"INSERT INTO public.members (id, user_id, organization_id, role, display_name, hourly_rate) "
        f"VALUES ('{mid}', '{uids[email]}', '{ORG}', '{role}', '{name}', {rate_sql});")

mgr_member = member_ids['demo-manager@example.com']
patterns = [('早番', '09:00', '15:00', 'work', 1), ('遅番', '15:00', '22:00', 'work', 2), ('通し', '09:00', '17:00', 'work', 3)]
for name, s, e, t, o in patterns:
    sql.append(
        f"INSERT INTO public.shift_patterns (organization_id, name, start_time, end_time, shift_type, sort_order, created_by) "
        f"VALUES ('{ORG}', '{name}', '{s}', '{e}', '{t}', {o}, '{mgr_member}');")

# 今週(8/24月-8/30日)=confirmed、来週(8/31-9/6)=pending。スタッフごとに回すローテ。
# rota[staff][weekday(Mon=0)] -> (start,end) or None(休み)
E, L, T = ('09:00', '15:00'), ('15:00', '22:00'), ('09:00', '17:00')
rota = [
    [E, E, None, L, E, T, None],   # 佐藤
    [L, None, E, E, None, L, T],   # 鈴木
    [None, T, L, None, L, E, E],   # 高橋
    [T, L, None, E, T, None, L],   # 田中
    [E, None, T, L, L, E, None],   # 伊藤
]
staff_emails = [p[0] for p in people if p[2] == 'staff']
# 管理タブの「月別人件費推移」グラフが2点だと空に見えるため、6月から過去分も積む。
weeks = [(datetime.date(2026, 6, 1) + datetime.timedelta(days=7 * i), 'confirmed') for i in range(13)]
weeks.append((datetime.date(2026, 8, 31), 'pending'))  # 来週=未確定週（録画で見せる）
for w, (monday, status) in enumerate(weeks):
    for si, email in enumerate(staff_emails):
        for d in range(7):
            slot = rota[si][(d + w) % 7]
            if slot is None:
                continue
            day = monday + datetime.timedelta(days=d)
            sql.append(
                f"INSERT INTO public.shifts (member_id, organization_id, shift_date, start_time, end_time, shift_type, status) "
                f"VALUES ('{member_ids[email]}', '{ORG}', '{day}', '{slot[0]}', '{slot[1]}', 'work', '{status}');")

sql.append(f"INSERT INTO public.submission_periods (organization_id, start_date, end_date) VALUES ('{ORG}', '2026-09-01', '2026-09-30');")
sql.append(f"INSERT INTO public.shift_deadlines (organization_id, target_year_month, deadline_date) VALUES ('{ORG}', '2026-09', '2026-08-25');")

sql.append('COMMIT;')
p = subprocess.run(
    ['docker', 'exec', '-i', 'supabase_db_tensor-curie', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    input='\n'.join(sql).encode(), capture_output=True)
if p.returncode != 0:
    print(p.stderr.decode()[-2000:]); sys.exit(1)
inserts = p.stdout.decode().count('INSERT')
print(f'seeded OK: {inserts} inserts')
