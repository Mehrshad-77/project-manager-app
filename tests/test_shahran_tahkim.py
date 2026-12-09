import io
import json
from urllib.parse import quote

import pytest
from openpyxl import load_workbook

URL = "/api/shahran/export/tahkim"
OPS_TITLE, DEP_TITLE = "عملیات‌های انجام شده", "واریزی شاتکریت"
OPS_HEAD = ["ردیف", "اسامی نفرات", "تعداد نفرات", "عملیات", "متراژ", "قیمت هر متر", "قیمت کل", "سهم هر نفر"]
DEP_HEAD = ["کارگر", "عملیات‌های انجام شده", "مبلغ کارکرد کل", "مساعده شخصی", "مساعده اتاق", "کسورات کل", "مبلغ قابل پرداخت"]

# Hand-calculated scenario:
#   row 1: 62 m x 300,000          = 18,600,000   / 4 people = 4,650,000 each
#   row 2: 10.5 m x 1,000,001      = 10,500,010.5 -> 10,500,011 (half up) / 2 = 5,250,005.5 -> 5,250,006
#   row 3: 0.001 m x 500           = 0.5 -> 1 / 1 person = 1
ROWS = [
    {"workers": ["Ali", "Reza", "Hasan", "Zed"], "count": 4, "operation": "mesh", "metrage": "62", "unit_price": 300_000},
    {"workers": ["Ali", "Reza"], "count": 2, "operation": "shot", "metrage": "10.5", "unit_price": 1_000_001},
    {"workers": ["Ali"], "count": 1, "operation": "mesh", "metrage": "0.001", "unit_price": 500},
]
# every worker in order (Mina took part in nothing); the two advances are typed by the user, کسورات کل is their sum
def person(name, personal=0, room=0):
    return {"name": name, "personal_advance": personal, "room_advance": room}


PEOPLE = [person("Ali", 400_007, 500_000), person("Hasan"), person("Mina"), person("Reza", 2, 4), person("Zed", 4_000_000, 650_000)]


def payload(table="operations", rows=ROWS, workers=None):
    return {"table": table, "rows": rows, "workers": PEOPLE if workers is None and table == "deposits" else workers or []}


def post(client, data):
    return client.post(URL, data={"data": data if isinstance(data, str) else json.dumps(data)})


def sheet(client, data):
    r = post(client, data)
    assert r.status_code == 200, r.text
    return load_workbook(io.BytesIO(r.content)).active


def rows_of(ws):
    return [list(r) for r in ws.iter_rows(values_only=True)]


# ---------- the two tables, cell by cell ----------
def test_operations_table(client):
    r = post(client, payload())
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    assert r.headers["content-disposition"] == 'attachment; filename="shahran-tahkim-operations.xlsx"' and r.content[:2] == b"PK"
    ws = load_workbook(io.BytesIO(r.content)).active
    assert ws.title == OPS_TITLE and ws.sheet_view.rightToLeft is True
    assert rows_of(ws) == [
        [OPS_TITLE] + [None] * 7,
        OPS_HEAD,
        [1, "Ali / Reza / Hasan / Zed", 4, "مش بندی", 62, 300_000, 18_600_000, 4_650_000],
        [2, "Ali / Reza", 2, "شات", 10.5, 1_000_001, 10_500_011, 5_250_006],
        [3, "Ali", 1, "مش بندی", 0.001, 500, 1, 1],
    ]


def test_deposits_table(client):
    r = post(client, payload("deposits"))
    assert r.headers["content-disposition"] == 'attachment; filename="shahran-tahkim-deposits.xlsx"'
    ws = load_workbook(io.BytesIO(r.content)).active
    assert ws.title == DEP_TITLE
    assert rows_of(ws) == [
        [DEP_TITLE] + [None] * 6,
        DEP_HEAD,
        ["Ali", "1، 2، 3", 9_900_007, 400_007, 500_000, 900_007, 9_000_000],   # 4,650,000 + 5,250,006 + 1; 400,007 + 500,000
        ["Hasan", "1", 4_650_000, 0, 0, 0, 4_650_000],
        ["Mina", None, 0, 0, 0, 0, 0],                                         # in no row: still listed
        ["Reza", "1، 2", 9_900_006, 2, 4, 6, 9_900_000],
        ["Zed", "1", 4_650_000, 4_000_000, 650_000, 4_650_000, 0],             # deductions equal to the amount earned are allowed
    ]


def test_deposits_follow_the_workers_order_and_the_rows(client):
    rows = [{"workers": ["B"], "count": 1, "operation": "shot", "metrage": "1", "unit_price": 10},
            {"workers": ["A", "B"], "count": 2, "operation": "shot", "metrage": "1", "unit_price": 10}]
    ws = sheet(client, payload("deposits", rows, [{"name": "B"}, {"name": "A"}]))   # advances default to 0
    assert rows_of(ws)[2:] == [["B", "1، 2", 15, 0, 0, 0, 15], ["A", "2", 5, 0, 0, 0, 5]]


def test_division_and_multiplication_round_half_up(client):
    rows = [{"workers": ["A", "B"], "count": 2, "operation": "mesh", "metrage": "1", "unit_price": 5},     # 5 / 2 = 2.5 -> 3
            {"workers": ["A", "B", "C"], "count": 3, "operation": "mesh", "metrage": "1", "unit_price": 10},  # 3.33 -> 3
            {"workers": ["A"], "count": 1, "operation": "mesh", "metrage": "2.5", "unit_price": 3},         # 7.5 -> 8
            {"workers": ["A"], "count": 1, "operation": "mesh", "metrage": "0", "unit_price": 999},         # 0
            {"workers": ["A", "B", "C"], "count": 3, "operation": "mesh", "metrage": "1", "unit_price": 8}]  # 2.67 -> 3
    got = [r[6:] for r in rows_of(sheet(client, payload("operations", rows)))[2:]]
    assert got == [[5, 3], [10, 3], [8, 8], [0, 0], [8, 3]]


def test_layout_and_print_setup(client):
    ops = sheet(client, payload())
    dep = sheet(client, payload("deposits"))
    for ws, cols, orientation in ((ops, 8, "landscape"), (dep, 7, "landscape")):
        last = ws.max_row
        assert [str(m) for m in ws.merged_cells.ranges] == [f"A1:{'ABCDEFGH'[cols - 1]}1"]       # the title spans the table
        assert ws["A1"].font.b and ws["A2"].font.b and ws["A2"].fill.fgColor.rgb.endswith("F4EBE8")
        for row in ws.iter_rows(min_row=2, max_col=cols):                                       # thin grid, heavy frame
            for c in row:
                b = c.border
                assert b.left.style == ("medium" if c.column == 1 else "thin") and b.right.style == ("medium" if c.column == cols else "thin"), c.coordinate
                assert b.top.style == "thin" and b.bottom.style == ("medium" if c.row == last else "thin"), c.coordinate
        assert all(c.border.top.style == "medium" for c in ws[1])
        assert ws.freeze_panes == "A3" and int(ws.page_setup.paperSize) == 9 and ws.page_setup.orientation == orientation
        assert ws.sheet_properties.pageSetUpPr.fitToPage and (ws.page_setup.fitToWidth, ws.page_setup.fitToHeight) == (1, 0)
        assert ws.print_title_rows == "$1:$2" and ws.print_options.horizontalCentered
        assert all(ws.row_dimensions[i].height >= 22 for i in range(1, last + 1))
    assert [ops.cell(3, k).number_format for k in range(1, 9)] == ["General"] * 5 + ["#,##0"] * 3   # metrage is not money
    assert [dep.cell(3, k).number_format for k in range(1, 8)] == ["General", "General"] + ["#,##0"] * 5
    assert ops["B3"].data_type == "s" and ops["C3"].data_type == "n" and ops["H3"].data_type == "n" and dep["C3"].data_type == "n"


def test_long_names_get_taller_rows(client):
    names = [f"Worker number {i}" for i in range(30)]
    rows = [{"workers": names, "count": 30, "operation": "mesh", "metrage": "1", "unit_price": 30}]
    ws = sheet(client, payload("operations", rows))
    assert ws.row_dimensions[3].height > 22 and len(rows_of(ws)[2][1].split(" / ")) == 30


def test_operations_ignores_the_workers_list_and_needs_none(client):
    assert rows_of(sheet(client, payload("operations")))[2][0] == 1
    bad_deduction = [person("Nobody", 10**13, 10**13)]          # only matters for the deposit table
    assert rows_of(sheet(client, payload("operations", ROWS, bad_deduction)))[2][0] == 1


def test_biggest_allowed_amounts(client):
    rows = [{"workers": ["A"], "count": 1, "operation": "mesh", "metrage": "1", "unit_price": 10**13} for _ in range(50)]
    ws = sheet(client, payload("deposits", rows, [person("A", 10**13, 10**13)]))
    assert rows_of(ws)[2] == ["A", "، ".join(map(str, range(1, 51))), 50 * 10**13, 10**13, 10**13, 2 * 10**13, 48 * 10**13]


def test_typed_text_never_runs_as_a_formula(client):
    rows = [{"workers": ["=1+1"], "count": 1, "operation": "mesh", "metrage": "1", "unit_price": 1}]
    for table in ("operations", "deposits"):
        ws = sheet(client, payload(table, rows, [{"name": "=1+1"}]))
        cell = ws["B3"] if table == "operations" else ws["A3"]
        assert cell.value == "=1+1" and cell.data_type == "s"


def test_text_is_trimmed(client):
    rows = [{"workers": ["  Ali  "], "count": 1, "operation": "mesh", "metrage": "1", "unit_price": 1}]
    assert rows_of(sheet(client, payload("deposits", rows, [{"name": "Ali "}])))[2][:2] == ["Ali", "1"]


def test_farsi_text_survives_the_form_encoding(client):
    # what a browser really sends: UTF-8 percent-encoded form body
    rows = [{"workers": ["بصیر", "هیبت"], "count": 2, "operation": "mesh", "metrage": "62", "unit_price": 300_000}]
    body = "data=" + quote(json.dumps(payload("operations", rows), ensure_ascii=False))
    r = client.post(URL, content=body, headers={"Content-Type": "application/x-www-form-urlencoded"})
    assert r.status_code == 200 and rows_of(load_workbook(io.BytesIO(r.content)).active)[2][1] == "بصیر / هیبت"


# ---------- bad requests ----------
def row(**kw):
    return {**ROWS[0], **kw}


def dep(rows=ROWS, workers=PEOPLE):
    return payload("deposits", rows, workers)


BAD = [
    "", "not json", "[]", '{"table": "operations"}', json.dumps({**payload(), "table": "salary"}),
    json.dumps(payload("operations", [])),                                                       # no rows
    json.dumps(payload("operations", [row()] * 51)),                                             # too many rows
    json.dumps(payload("operations", [row(count=3)])),                                           # 4 names, count 3
    json.dumps(payload("operations", [row(count=5)])),                                           # 4 names, count 5
    json.dumps(payload("operations", [row(count="4")])), json.dumps(payload("operations", [row(count=0)])),
    json.dumps(payload("operations", [row(workers=[], count=1)])),                               # nobody
    json.dumps(payload("operations", [row(workers=["Ali", "Ali"], count=2)])),                   # twice in one row
    json.dumps(payload("operations", [row(workers=["", "B", "C", "D"])])),
    json.dumps(payload("operations", [row(operation="paint")])), json.dumps(payload("operations", [row(operation="")])),
    json.dumps(payload("operations", [row(metrage="-1")])), json.dumps(payload("operations", [row(metrage="1.0001")])),
    json.dumps(payload("operations", [row(metrage="abc")])), json.dumps(payload("operations", [row(metrage="1000001")])),
    json.dumps(payload("operations", [row(unit_price=-1)])), json.dumps(payload("operations", [row(unit_price="5")])),
    json.dumps(payload("operations", [row(unit_price=1.5)])), json.dumps(payload("operations", [row(unit_price=10**13 + 1)])),
    json.dumps(payload("operations", [row(metrage="1000000", unit_price=10**13)])),              # row total above the limit
    json.dumps(dep(workers=[p for p in PEOPLE if p["name"] != "Reza"])),                         # a name missing from the list
    json.dumps(dep(workers=PEOPLE + [person("Ali")])),                                           # a worker listed twice
    json.dumps(dep(workers=[person("Zed", 4_650_001, 0) if p["name"] == "Zed" else p for p in PEOPLE])),   # personal advance > earned
    json.dumps(dep(workers=[person("Zed", 0, 4_650_001) if p["name"] == "Zed" else p for p in PEOPLE])),   # room advance > earned
    json.dumps(dep(workers=[person("Zed", 4_000_000, 650_001) if p["name"] == "Zed" else p for p in PEOPLE])),   # each fine, the sum is not
    json.dumps(dep(workers=[person("Ali", -1, 0) if p["name"] == "Ali" else p for p in PEOPLE])),
    json.dumps(dep(workers=[person("Ali", 0, -1) if p["name"] == "Ali" else p for p in PEOPLE])),
    json.dumps(dep(workers=[{**p, "personal_advance": "5"} if p["name"] == "Ali" else p for p in PEOPLE])),
    json.dumps(dep(workers=[{**p, "room_advance": 1.5} if p["name"] == "Ali" else p for p in PEOPLE])),
    json.dumps(dep(workers=[person("Ali", 10**13 + 1, 0) if p["name"] == "Ali" else p for p in PEOPLE])),
    json.dumps(dep(workers=[person("Ali", 0, 10**13 + 1) if p["name"] == "Ali" else p for p in PEOPLE])),
    json.dumps(dep(workers=[person("")] + PEOPLE)),
]


@pytest.mark.parametrize("data", BAD)
def test_bad_requests_are_422(client, data):
    assert post(client, data).status_code == 422


def test_missing_field_and_get(client):
    assert client.post(URL).status_code == 422
    assert client.post(URL, data={"other": "{}"}).status_code == 422
    assert client.get(URL).status_code == 422          # POST only; the table downloads stay as they were