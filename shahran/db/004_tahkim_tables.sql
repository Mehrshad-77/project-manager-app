-- shahran: the rows of the عملیات تحکیم tab (عملیات‌های انجام شده), saved as they are typed (not grouped by month).
-- One row per operation; who took part is in tahkim_row_workers. Safe to re-run.
-- The count (تعداد نفرات) is not stored: it is the number of workers of the row. The price columns are
-- computed by the page and the Excel file, never stored. After this file, re-run 003_app_grants.sql.

CREATE TABLE IF NOT EXISTS shahran.tahkim_rows (
    row_id     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,   -- the order of the rows
    operation  TEXT          NOT NULL CHECK (operation IN ('mesh', 'shot')),   -- مش بندی / شات
    metrage    NUMERIC(10,3) NOT NULL CHECK (metrage BETWEEN 0 AND 1000000),
    unit_price BIGINT        NOT NULL CHECK (unit_price BETWEEN 0 AND 10000000000000)   -- قیمت هر متر, rials
);

CREATE TABLE IF NOT EXISTS shahran.tahkim_row_workers (
    row_id    BIGINT  NOT NULL REFERENCES shahran.tahkim_rows (row_id) ON DELETE CASCADE,
    worker_id INTEGER NOT NULL REFERENCES shahran.workers (worker_id),   -- a worker in a saved row cannot be deleted
    PRIMARY KEY (row_id, worker_id)
);