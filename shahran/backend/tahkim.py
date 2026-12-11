"""shahran: the consolidation tab (عملیات تحکیم): the table of operations done (عملیات‌های انجام شده) is saved in the
database (tahkim_rows / tahkim_row_workers, see shahran/db/004), and both it and the deposit table worked out from it
(واریزی شاتکریت) download as print-ready Excel files. The Excel files are built from what the page sends (so unsaved
rows can be downloaded too); the advances typed in the deposit table are not stored."""
import io
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal
from urllib.parse import parse_qs

import psycopg
from fastapi import APIRouter, HTTPException, Path, Request, Response
from openpyxl import Workbook
from openpyxl.styles import Border, Font
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.properties import PageSetupProperties
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.db import db
from app.export import CELL, HEAD_FILL, MEDIUM, THIN, XLSX_TYPE, _height

router = APIRouter()  # included by shahran/backend/routes.py

MONEY_MAX = 10**13  # every amount and every row total (the same limit as the invoice)
MAX_ROWS = 50
INT_MAX = 2_147_483_647  # PostgreSQL INTEGER limit
BIGINT_MAX = 9_223_372_036_854_775_807
MAX_PEOPLE = 1000
OPERATIONS = {"mesh": "مش بندی", "shot": "شات"}
TITLES = {"operations": "عملیات‌های انجام شده", "deposits": "واریزی شاتکریت"}
HEADERS = {
    "operations": ["ردیف", "اسامی نفرات", "تعداد نفرات", "عملیات", "متراژ", "قیمت هر متر", "قیمت کل", "سهم هر نفر"],
    "deposits": ["کارگر", "عملیات‌های انجام شده", "مبلغ کارکرد کل", "مساعده شخصی", "مساعده اتاق", "کسورات کل", "مبلغ قابل پرداخت"],
}
WIDTHS = {"operations": [8, 36, 12, 14, 12, 18, 20, 20], "deposits": [24, 24, 20, 20, 20, 20, 22]}
AMOUNT = "#,##0"
Name = Annotated[str, Field(min_length=1, max_length=100)]


# ---------- what the page sends ----------
class RowCore(BaseModel):
    """What every operation row has: how it was done, how much, at what price. The count is the number of workers."""
    model_config = ConfigDict(str_strip_whitespace=True)
    count: int = Field(strict=True, ge=1, le=MAX_PEOPLE)  # تعداد نفرات: must equal the number of workers
    operation: Literal["mesh", "shot"]
    metrage: Decimal = Field(ge=0, le=10**6, decimal_places=3)
    unit_price: int = Field(strict=True, ge=0, le=MONEY_MAX)  # قیمت هر متر, rials

    @property
    def total(self) -> int:  # قیمت کل = متراژ × قیمت هر متر, whole rials (halves round up)
        return int((self.metrage * self.unit_price).quantize(Decimal(1), rounding=ROUND_HALF_UP))

    @property
    def share(self) -> int:  # سهم هر نفر = قیمت کل ÷ تعداد نفرات, whole rials (halves round up)
        return (2 * self.total + self.count) // (2 * self.count)

    @model_validator(mode="after")
    def _total_fits(self):
        if self.total > MONEY_MAX:
            raise ValueError(f"metrage x unit price is above {MONEY_MAX}")
        return self


class Row(RowCore):
    """A row of the Excel request: the workers are named."""
    workers: list[Name] = Field(min_length=1, max_length=MAX_PEOPLE)  # اسامی نفرات

    @model_validator(mode="after")
    def _names(self):
        if len(set(self.workers)) != len(self.workers):
            raise ValueError("a worker is listed twice in one row")
        if self.count != len(self.workers):
            raise ValueError("count must equal the number of names")
        return self


class Person(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: Name
    personal_advance: int = Field(0, strict=True, ge=0, le=MONEY_MAX)  # مساعده شخصی
    room_advance: int = Field(0, strict=True, ge=0, le=MONEY_MAX)  # مساعده اتاق

    @property
    def deduction(self) -> int:  # کسورات کل = مساعده شخصی + مساعده اتاق (never typed)
        return self.personal_advance + self.room_advance


class Tahkim(BaseModel):
    table: Literal["operations", "deposits"]
    rows: list[Row] = Field(min_length=1, max_length=MAX_ROWS)
    workers: list[Person] = Field(default_factory=list, max_length=MAX_PEOPLE)  # every worker, in order (deposits only)

    @property
    def earned(self) -> dict[str, int]:  # مبلغ کارکرد کل: the sum of a worker's shares
        out: dict[str, int] = {}
        for r in self.rows:
            for n in r.workers:
                out[n] = out.get(n, 0) + r.share
        return out

    @property
    def numbers(self) -> dict[str, list[int]]:  # the row numbers a worker took part in
        out: dict[str, list[int]] = {}
        for i, r in enumerate(self.rows, 1):
            for n in r.workers:
                out.setdefault(n, []).append(i)
        return out

    @model_validator(mode="after")
    def _deposits(self):
        if self.table != "deposits":
            return self
        names = [p.name for p in self.workers]
        if len(set(names)) != len(names):
            raise ValueError("a worker is listed twice")
        unknown = {n for r in self.rows for n in r.workers} - set(names)
        if unknown:
            raise ValueError(f"workers missing from the list: {sorted(unknown)}")
        earned = self.earned
        for p in self.workers:
            if p.deduction > earned.get(p.name, 0):
                raise ValueError(f"the deduction of {p.name} is above the amount earned")
        return self


# ---------- the workbook ----------
def _num(x: Decimal):
    return int(x) if x == x.to_integral_value() else float(x)


def _workbook(table: str, rows: list[list]) -> bytes:
    title, headers, widths = TITLES[table], HEADERS[table], WIDTHS[table]
    n = len(headers)
    wb = Workbook()
    ws = wb.active
    ws.title = title
    ws.sheet_view.rightToLeft = True
    ws.append([title])
    ws.append(headers)
    for r in rows:
        ws.append(r)
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=n)
    last = ws.max_row
    for row in ws.iter_rows(max_col=n):  # thin black grid, heavy frame; creates the empty cells too
        for c in row:
            r, k = c.row, c.column
            c.border = Border(left=MEDIUM if k == 1 else THIN, right=MEDIUM if k == n else THIN,
                              top=MEDIUM if r == 1 else THIN, bottom=MEDIUM if r == last else THIN)
            c.alignment = CELL
            if c.data_type == "f":  # typed text such as "=1+1" must stay text
                c.data_type = "s"
            elif r > 2 and isinstance(c.value, (int, float)) and k >= (6 if table == "operations" else 3):
                c.number_format = AMOUNT
    first = ws.cell(1, 1)  # a merged box takes its outline from its first cell: give it the box's right edge
    first.border = Border(left=first.border.left, top=first.border.top, bottom=first.border.bottom,
                          right=ws.cell(1, n).border.right)
    for c in ws[1]:
        c.font = Font(bold=True, size=14, color="3B1515")
    for c in ws[2]:
        c.font, c.fill = Font(bold=True, color="3B1515"), HEAD_FILL
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    for r in range(1, last + 1):  # taller rows; wrapped text gets the extra lines it needs
        cells = [c.value for c in ws[r][:n]]
        ws.row_dimensions[r].height = _height(cells[:1], [sum(widths)], 28) if r == 1 else _height(cells, widths, 22)
    ws.freeze_panes = "A3"  # on paper: A4, one page wide, header repeated on every page
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.orientation = "landscape" if n > 5 else "portrait"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.print_title_rows = "1:2"
    ws.print_options.horizontalCentered = True
    ws.oddFooter.center.text = "&P / &N"
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def tahkim_xlsx(t: Tahkim) -> bytes:
    if t.table == "operations":
        rows = [[i, " / ".join(r.workers), r.count, OPERATIONS[r.operation], _num(r.metrage), r.unit_price, r.total, r.share]
                for i, r in enumerate(t.rows, 1)]
    else:
        earned, numbers = t.earned, t.numbers
        rows = [[p.name, "، ".join(map(str, numbers.get(p.name, []))) or None, earned.get(p.name, 0), p.personal_advance,
                 p.room_advance, p.deduction, earned.get(p.name, 0) - p.deduction] for p in t.workers]
    return _workbook(t.table, rows)


@router.post("/export/tahkim")
async def export_tahkim(request: Request):
    """Download one of the two tables of the tab as .xlsx. The page submits an ordinary form with one field, `data`,
    holding everything as JSON (see Tahkim): a form post downloads the same way the other export buttons do."""
    data = parse_qs((await request.body()).decode("utf-8", "replace")).get("data", [""])[0]
    try:
        tahkim = Tahkim.model_validate_json(data)
    except ValueError as e:  # pydantic's ValidationError
        raise HTTPException(422, str(e))
    return Response(tahkim_xlsx(tahkim), media_type=XLSX_TYPE,
                    headers={"Content-Disposition": f'attachment; filename="shahran-tahkim-{tahkim.table}.xlsx"'})


# ---------- saving the rows of the first table ----------
class RowIn(RowCore):
    """A row to save: the workers are given by id."""
    worker_ids: list[Annotated[int, Field(strict=True, gt=0, le=INT_MAX)]] = Field(min_length=1, max_length=MAX_PEOPLE)

    @model_validator(mode="after")
    def _ids(self):
        if len(set(self.worker_ids)) != len(self.worker_ids):
            raise ValueError("a worker is listed twice in one row")
        if self.count != len(self.worker_ids):
            raise ValueError("count must equal the number of workers")
        return self


class RowOut(BaseModel):
    row_id: int
    worker_ids: list[int]  # in name order
    operation: str
    metrage: str  # '62', '10.5', '0.001': never '62.000'
    unit_price: int


RowPath = Path(gt=0, le=BIGINT_MAX)


def _rows(conn, row_id=None) -> list[dict]:
    rows = conn.execute(
        """SELECT r.row_id, r.operation, r.metrage, r.unit_price,
                  coalesce(array_agg(rw.worker_id ORDER BY w.full_name, w.worker_id)
                           FILTER (WHERE rw.worker_id IS NOT NULL), '{}') AS worker_ids
           FROM shahran.tahkim_rows r
           LEFT JOIN shahran.tahkim_row_workers rw USING (row_id)
           LEFT JOIN shahran.workers w ON w.worker_id = rw.worker_id
           WHERE %s::bigint IS NULL OR r.row_id = %s
           GROUP BY r.row_id ORDER BY r.row_id""",
        (row_id, row_id),
    ).fetchall()
    for r in rows:
        r["metrage"] = format(r["metrage"].normalize(), "f")
    return rows


def _save(row_id, body: RowIn) -> dict:
    """Insert (row_id None) or replace a row and its workers in one transaction."""
    try:
        with db() as conn:
            if row_id is None:
                if conn.execute("SELECT count(*) AS n FROM shahran.tahkim_rows").fetchone()["n"] >= MAX_ROWS:
                    raise HTTPException(409, f"at most {MAX_ROWS} rows can be saved")
                row_id = conn.execute(
                    "INSERT INTO shahran.tahkim_rows (operation, metrage, unit_price) VALUES (%s, %s, %s) RETURNING row_id",
                    (body.operation, body.metrage, body.unit_price)).fetchone()["row_id"]
            else:
                if not conn.execute(
                        "UPDATE shahran.tahkim_rows SET operation = %s, metrage = %s, unit_price = %s WHERE row_id = %s RETURNING 1 AS ok",
                        (body.operation, body.metrage, body.unit_price, row_id)).fetchone():
                    raise HTTPException(404, "row not found")
                conn.execute("DELETE FROM shahran.tahkim_row_workers WHERE row_id = %s", (row_id,))
            conn.cursor().executemany("INSERT INTO shahran.tahkim_row_workers (row_id, worker_id) VALUES (%s, %s)",
                                      [(row_id, w) for w in body.worker_ids])
            return _rows(conn, row_id)[0]
    except psycopg.errors.ForeignKeyViolation:
        raise HTTPException(409, "a worker does not exist")


@router.get("/tahkim-rows", response_model=list[RowOut])
def list_rows():
    """The saved rows of عملیات‌های انجام شده, oldest first."""
    with db() as conn:
        return _rows(conn)


@router.post("/tahkim-rows", status_code=201, response_model=RowOut)
def create_row(body: RowIn):
    """Save a new row. 409 if a worker does not exist or 50 rows are already saved."""
    return _save(None, body)


@router.put("/tahkim-rows/{row_id}", response_model=RowOut)
def replace_row(body: RowIn, row_id: int = RowPath):
    """Replace a saved row (all of it). 404 if it is gone."""
    return _save(row_id, body)


@router.delete("/tahkim-rows/{row_id}", status_code=204)
def delete_row(row_id: int = RowPath):
    with db() as conn:
        if not conn.execute("DELETE FROM shahran.tahkim_rows WHERE row_id = %s RETURNING 1 AS ok", (row_id,)).fetchone():
            raise HTTPException(404, "row not found")
    return Response(status_code=204)