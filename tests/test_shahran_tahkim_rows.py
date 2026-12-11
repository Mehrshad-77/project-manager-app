import psycopg
import pytest

BASE = "/api/shahran/tahkim-rows"


@pytest.fixture(autouse=True)
def clean(database):
    with psycopg.connect(pytest.admin_url, autocommit=True) as conn:
        conn.execute("TRUNCATE shahran.tahkim_rows, shahran.workers RESTART IDENTITY CASCADE")


def worker(admin, name):
    return admin.execute("INSERT INTO shahran.workers (full_name, role, daily_salary) VALUES (%s, 'simple', 1) RETURNING worker_id",
                         (name,)).fetchone()[0]


def body(ids, **kw):
    return {"worker_ids": ids, "count": len(ids), "operation": "mesh", "metrage": "62", "unit_price": 300_000, **kw}


def saved(admin):
    return admin.execute("SELECT count(*) FROM shahran.tahkim_rows").fetchone()[0], \
           admin.execute("SELECT count(*) FROM shahran.tahkim_row_workers").fetchone()[0]


# ---------- save, list, replace, delete ----------
def test_create_and_list(client, admin):
    zed, ali, reza = worker(admin, "Zed"), worker(admin, "Ali"), worker(admin, "Reza")
    r = client.post(BASE, json=body([zed, ali, reza], metrage="10.5", operation="shot", unit_price=1_000_001))
    assert r.status_code == 201
    assert r.json() == {"row_id": 1, "worker_ids": [ali, reza, zed], "operation": "shot", "metrage": "10.5", "unit_price": 1_000_001}   # names in name order
    client.post(BASE, json=body([ali]))
    assert [(x["row_id"], x["worker_ids"]) for x in client.get(BASE).json()] == [(1, [ali, reza, zed]), (2, [ali])]
    assert saved(admin) == (2, 4)


def test_empty_list(client):
    assert client.get(BASE).json() == []


@pytest.mark.parametrize("metrage,shown", [("62", "62"), ("62.000", "62"), ("0.001", "0.001"), ("0", "0"), ("100", "100"),
                                           ("1000000", "1000000"), ("12.50", "12.5"), ("0.100", "0.1")])
def test_metrage_comes_back_as_typed_without_trailing_zeros(client, admin, metrage, shown):
    wid = worker(admin, "Ali")
    assert client.post(BASE, json=body([wid], metrage=metrage)).json()["metrage"] == shown
    assert client.get(BASE).json()[0]["metrage"] == shown


def test_replace_changes_everything_including_the_workers(client, admin):
    ali, reza, hasan = worker(admin, "Ali"), worker(admin, "Reza"), worker(admin, "Hasan")
    client.post(BASE, json=body([ali, reza]))
    r = client.put(f"{BASE}/1", json=body([hasan], operation="shot", metrage="1.5", unit_price=7))
    assert r.status_code == 200
    assert r.json() == {"row_id": 1, "worker_ids": [hasan], "operation": "shot", "metrage": "1.5", "unit_price": 7}
    assert client.get(BASE).json() == [r.json()] and saved(admin) == (1, 1)


def test_replace_keeps_the_position_of_the_row(client, admin):
    ali = worker(admin, "Ali")
    for _ in range(3):
        client.post(BASE, json=body([ali]))
    client.put(f"{BASE}/2", json=body([ali], unit_price=5))
    assert [(x["row_id"], x["unit_price"]) for x in client.get(BASE).json()] == [(1, 300_000), (2, 5), (3, 300_000)]


def test_delete_removes_the_row_and_its_workers_but_not_the_workers(client, admin):
    ali = worker(admin, "Ali")
    client.post(BASE, json=body([ali])); client.post(BASE, json=body([ali]))
    assert client.delete(f"{BASE}/1").status_code == 204
    assert client.delete(f"{BASE}/1").status_code == 404
    assert [x["row_id"] for x in client.get(BASE).json()] == [2] and saved(admin) == (1, 1)
    assert admin.execute("SELECT count(*) FROM shahran.workers").fetchone()[0] == 1


def test_missing_row_is_404(client, admin):
    ali = worker(admin, "Ali")
    assert client.put(f"{BASE}/99", json=body([ali])).status_code == 404
    assert client.delete(f"{BASE}/99").status_code == 404
    assert saved(admin) == (0, 0)


@pytest.mark.parametrize("path", ["0", "-1", "abc", "9223372036854775808"])
def test_bad_row_ids_are_422(client, admin, path):
    ali = worker(admin, "Ali")
    assert client.put(f"{BASE}/{path}", json=body([ali])).status_code == 422
    assert client.delete(f"{BASE}/{path}").status_code == 422


# ---------- the same rules as the page and the Excel file ----------
def bad_bodies(ali, reza):
    ok = body([ali, reza])
    return [
        {}, {**ok, "worker_ids": []}, {**ok, "count": 1}, {**ok, "count": 3}, {**ok, "count": "2"}, {**ok, "count": 0},
        {**ok, "worker_ids": [ali, ali]}, {**ok, "worker_ids": [str(ali), reza]}, {**ok, "worker_ids": [0, reza]},
        {**ok, "worker_ids": [ali, 2**31]}, {**ok, "worker_ids": [True, reza]}, {**ok, "worker_ids": "1,2"},
        {**ok, "operation": "paint"}, {**ok, "operation": ""}, {k: v for k, v in ok.items() if k != "operation"},
        {**ok, "metrage": "-1"}, {**ok, "metrage": "1.0001"}, {**ok, "metrage": "abc"}, {**ok, "metrage": "1000001"},
        {**ok, "unit_price": -1}, {**ok, "unit_price": "5"}, {**ok, "unit_price": 1.5}, {**ok, "unit_price": 10**13 + 1},
        {**ok, "metrage": "1000000", "unit_price": 10**13},          # row total above the limit
    ]


def test_bad_bodies_are_422_and_nothing_is_saved(client, admin):
    ali, reza = worker(admin, "Ali"), worker(admin, "Reza")
    client.post(BASE, json=body([ali]))
    before = client.get(BASE).json()
    for b in bad_bodies(ali, reza):
        assert client.post(BASE, json=b).status_code == 422, b
        assert client.put(f"{BASE}/1", json=b).status_code == 422, b
    assert client.get(BASE).json() == before and saved(admin) == (1, 1)


def test_biggest_allowed_values(client, admin):
    ali = worker(admin, "Ali")
    assert client.post(BASE, json=body([ali], metrage="1", unit_price=10**13)).status_code == 201
    assert client.post(BASE, json=body([ali], metrage="1000000", unit_price=10**7)).status_code == 201   # exactly 10^13
    assert client.post(BASE, json=body([ali], metrage="1000000", unit_price=10**7 + 1)).status_code == 422


# ---------- the database keeps the rules even without the API ----------
def test_unknown_worker_is_409_and_nothing_is_left_behind(client, admin):
    ali = worker(admin, "Ali")
    assert client.post(BASE, json=body([ali, 999])).status_code == 409
    assert saved(admin) == (0, 0)                                     # the half-made row was rolled back
    rid = client.post(BASE, json=body([ali])).json()["row_id"]    # (the rolled-back insert above used up an id)
    r = client.put(f"{BASE}/{rid}", json=body([999], unit_price=5))
    assert r.status_code == 409
    assert client.get(BASE).json()[0]["worker_ids"] == [ali] and client.get(BASE).json()[0]["unit_price"] == 300_000   # unchanged


def test_fifty_rows_at_most(client, admin):
    ali = worker(admin, "Ali")
    for _ in range(50):
        assert client.post(BASE, json=body([ali])).status_code == 201
    assert client.post(BASE, json=body([ali])).status_code == 409 and saved(admin)[0] == 50
    client.delete(f"{BASE}/7")
    assert client.post(BASE, json=body([ali])).status_code == 201


def test_a_worker_in_a_saved_row_cannot_be_deleted_until_the_row_is(client, admin):
    ali = worker(admin, "Ali")
    client.post(BASE, json=body([ali]))
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        admin.execute("DELETE FROM shahran.workers WHERE worker_id = %s", (ali,))
    client.delete(f"{BASE}/1")
    admin.execute("DELETE FROM shahran.workers WHERE worker_id = %s", (ali,))


def test_db_rules_hold_even_when_api_is_bypassed(admin):
    ali = worker(admin, "Ali")
    for stmt in ("INSERT INTO shahran.tahkim_rows (operation, metrage, unit_price) VALUES ('paint', 1, 1)",
                 "INSERT INTO shahran.tahkim_rows (operation, metrage, unit_price) VALUES ('mesh', -1, 1)",
                 "INSERT INTO shahran.tahkim_rows (operation, metrage, unit_price) VALUES ('mesh', 1000001, 1)",
                 "INSERT INTO shahran.tahkim_rows (operation, metrage, unit_price) VALUES ('mesh', 1, -1)",
                 "INSERT INTO shahran.tahkim_rows (operation, metrage, unit_price) VALUES ('mesh', 1, 10000000000001)",
                 "INSERT INTO shahran.tahkim_row_workers VALUES (1, 1)"):
        with pytest.raises(psycopg.Error):
            admin.execute(stmt)
    rid = admin.execute("INSERT INTO shahran.tahkim_rows (operation, metrage, unit_price) VALUES ('mesh', 1, 1) RETURNING row_id").fetchone()[0]
    admin.execute("INSERT INTO shahran.tahkim_row_workers VALUES (%s, %s)", (rid, ali))
    with pytest.raises(psycopg.errors.UniqueViolation):
        admin.execute("INSERT INTO shahran.tahkim_row_workers VALUES (%s, %s)", (rid, ali))


def test_app_role_is_least_privilege_on_the_new_tables(database):
    with psycopg.connect(pytest.app_url, autocommit=True) as conn:
        conn.execute("SELECT * FROM shahran.tahkim_rows"); conn.execute("SELECT * FROM shahran.tahkim_row_workers")
        for stmt in ("DROP TABLE shahran.tahkim_rows", "TRUNCATE shahran.tahkim_rows", "ALTER TABLE shahran.tahkim_rows DROP COLUMN metrage",
                     "CREATE TABLE shahran.x (a int)"):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(stmt)