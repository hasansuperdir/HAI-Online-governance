-- Priority "Authority obligation" (Hasan, 2026-12-03). The originator must attach
-- the proof (regulation, memorandum, authority letter or email) before submitting.
alter type jrf_priority add value if not exists 'authority';
