"""shahran: the consolidation tab (عملیات تحکیم) as print-ready Excel files: the table of operations done
(عملیات‌های انجام شده) and the deposit table worked out from it (واریزی شاتکریت).
Nothing is stored: the page sends what the person typed and gets the .xlsx back."""
import io
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal
from urllib.parse import parse_qs

from fastapi import APIRouter, HTTPException, Request, Response
from openpyxl import Workbook
from openpyxl.styles import Border, Font
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.properties import PageSetupProperties
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.export import CELL, HEAD_FILL, MEDIUM, THIN, XLSX_TYPE, _height

router = APIRouter()  # included by shahran/backend/routes.py

MONEY_MAX = 10**13  # every amount and every row total (the same limit as the invoice)
MAX_ROWS = 50
MAX_PEOPLE = 1000
OPERATIONS = {"mesh": "مش بندی", "shot": "شات", "mesh-shot": "مش و شات"}  # the operation names in the operations table
TITLES = {"operations": "عملیات‌های انجام شده", "deposits": "واریزی شاتکریت"}
HEADERS = {
    "operations": ["ردیف", "اسامی نفرات", "تعداد نفرات", "عملیات", "متراژ", "قیمت هر متر", "قیمت کل", "سهم هر نفر"],
    "deposits": ["کارگر", "عملیات‌های انجام شده", "مبلغ کارکرد کل", "مساعده شخصی", "مساعده اتاق", "کسورات کل", "مبلغ قابل پرداخت"],
}
WIDTHS = {"operations": [8, 36, 12, 14, 12, 18, 20, 20], "deposits": [24, 24, 20, 20, 20, 20, 22]}
AMOUNT = "#,##0"
Name = Annotated[str, Field(min_length=1, max_length=100)]


# ---------- what the page sends ----------
class Row(BaseModel):
    """One operation: who did it, how much, at what price."""
    model_config = ConfigDict(str_strip_whitespace=True)
    workers: list[Name] = Field(min_length=1, max_length=MAX_PEOPLE)  # اسامی نفرات
    count: int = Field(strict=True, ge=1, le=MAX_PEOPLE)  # تعداد نفرات: must equal the number of names
    operation: Literal["mesh", "shot", "mesh-shot"]
    metrage: Decimal = Field(ge=0, le=10**6, decimal_places=3)
    unit_price: int = Field(strict=True, ge=0, le=MONEY_MAX)  # قیمت هر متر, rials

    @property
    def total(self) -> int:  # قیمت کل = متراژ × قیمت هر متر, whole rials (halves round up)
        return int((self.metrage * self.unit_price).quantize(Decimal(1), rounding=ROUND_HALF_UP))

    @property
    def share(self) -> int:  # سهم هر نفر = قیمت کل ÷ تعداد نفرات, whole rials (halves round up)
        return (2 * self.total + self.count) // (2 * self.count)

    @model_validator(mode="after")
    def _consistent(self):
        if len(set(self.workers)) != len(self.workers):
            raise ValueError("a worker is listed twice in one row")
        if self.count != len(self.workers):
            raise ValueError("count must equal the number of names")
        if self.total > MONEY_MAX:
            raise ValueError(f"metrage x unit price is above {MONEY_MAX}")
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