-- Legal obligation requests are verified by Legal before EMO (Hasan, 2026-12-03).
alter type jrf_status add value if not exists 'legal_review' after 'head_preparing';
