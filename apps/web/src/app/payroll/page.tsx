"use client";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import { api, apiBlob, getContext } from "@/lib/api";
type Employee = {
  id: string;
  active: boolean;
  profiles?: { full_name?: string };
};
type Entry = {
  id: string;
  membership_id: string;
  employee_name: string;
  period_start: string;
  period_end: string;
  base_salary: number;
  bonus: number;
  deductions: number;
  status: string;
  note?: string;
  paid_at?: string;
};
const month = () => new Date().toISOString().slice(0, 7),
  money = (n: number) => (n || 0).toLocaleString("ru-RU") + " UZS";
const statusNames: Record<string, string> = {
  draft: "Черновик",
  approved: "Утверждено",
  paid: "Выплачено",
};
export default function Page() {
  const [org, setOrg] = useState(""),
    [employees, setEmployees] = useState<Employee[]>([]),
    [entries, setEntries] = useState<Entry[]>([]),
    [editing, setEditing] = useState<Entry | null>(null),
    [employee, setEmployee] = useState(""),
    [period, setPeriod] = useState(month()),
    [base, setBase] = useState(0),
    [bonus, setBonus] = useState(0),
    [deductions, setDeductions] = useState(0),
    [note, setNote] = useState(""),
    [statusFilter, setStatusFilter] = useState(""),
    [periodFilter, setPeriodFilter] = useState(""),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState("");
  async function load(o: string) {
    const [e, p] = await Promise.all([
      api<Employee[]>("/api/employees", o),
      api<Entry[]>("/api/payroll", o),
    ]);
    setEmployees(e);
    setEntries(p);
    if (!employee && e[0]) setEmployee(e[0].id);
  }
  useEffect(() => {
    getContext()
      .then((c) => {
        setOrg(c.organization_id);
        return load(c.organization_id);
      })
      .catch(() => setMsg("Не удалось загрузить зарплату"));
  }, []);
  const shown = useMemo(
    () =>
      entries.filter(
        (x) =>
          (!statusFilter || x.status === statusFilter) &&
          (!periodFilter || x.period_start.startsWith(periodFilter)),
      ),
    [entries, statusFilter, periodFilter],
  );
  const totals = shown.reduce(
    (r, x) => ({
      base: r.base + x.base_salary,
      bonus: r.bonus + x.bonus,
      deductions: r.deductions + x.deductions,
      payable: r.payable + x.base_salary + x.bonus - x.deductions,
    }),
    { base: 0, bonus: 0, deductions: 0, payable: 0 },
  );
  function reset() {
    setEditing(null);
    setBase(0);
    setBonus(0);
    setDeductions(0);
    setNote("");
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      if (editing) {
        await api("/api/payroll/" + editing.id, org, {
          method: "PATCH",
          body: JSON.stringify({
            organization_id: org,
            base_salary: base,
            bonus,
            deductions,
            note,
          }),
        });
      } else {
        const start = period + "-01",
          end = new Date(
            Number(period.slice(0, 4)),
            Number(period.slice(5, 7)),
            0,
          )
            .toISOString()
            .slice(0, 10);
        await api("/api/payroll", org, {
          method: "POST",
          body: JSON.stringify({
            organization_id: org,
            membership_id: employee,
            period_start: start,
            period_end: end,
            base_salary: base,
            bonus,
            deductions,
            note,
          }),
        });
      }
      setMsg(editing ? "Черновик обновлён" : "Начисление создано");
      reset();
      await load(org);
    } catch (error) {
      setMsg(
        error instanceof Error
          ? error.message
          : "Не удалось сохранить начисление",
      );
    } finally {
      setBusy(false);
    }
  }
  async function advance(x: Entry) {
    const next =
      x.status === "draft" ? "approved" : x.status === "approved" ? "paid" : "";
    if (!next || busy) return;
    if (
      next === "paid" &&
      !confirm(
        `Подтвердить выплату ${money(x.base_salary + x.bonus - x.deductions)} сотруднику ${x.employee_name}?`,
      )
    )
      return;
    setBusy(true);
    try {
      await api("/api/payroll/" + x.id, org, {
        method: "PATCH",
        body: JSON.stringify({ organization_id: org, status: next }),
      });
      setMsg(next === "paid" ? "Выплата отмечена" : "Начисление утверждено");
      await load(org);
    } catch (error) {
      setMsg(
        error instanceof Error ? error.message : "Не удалось изменить статус",
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove(x: Entry) {
    if (!confirm("Удалить черновик начисления?") || busy) return;
    setBusy(true);
    try {
      await api("/api/payroll/" + x.id, org, { method: "DELETE" });
      await load(org);
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Не удалось удалить");
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    const { blob, filename } = await apiBlob("/api/payroll/export", org);
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <main className="shell">
      <Sidebar />
      <section className="content posterContent">
        <header className="posterHeader">
          <div>
            <h1>Зарплата</h1>
            <p>Начисления, премии, удержания и выплаты</p>
          </div>
          <div className="headerActions">
            <button onClick={download}>Экспорт Excel</button>
          </div>
        </header>
        {msg && (
          <div className="toast" role="status">
            {msg}
          </div>
        )}
        <div className="toolbar">
          <input
            aria-label="Фильтр по месяцу"
            type="month"
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value)}
          />
          <select
            aria-label="Фильтр по статусу"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">Все статусы</option>
            {Object.entries(statusNames).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              setPeriodFilter("");
              setStatusFilter("");
            }}
          >
            Сбросить
          </button>
        </div>
        <section className="stats">
          <article>
            <span>Оклад</span>
            <b>{money(totals.base)}</b>
          </article>
          <article>
            <span>Премии</span>
            <b>{money(totals.bonus)}</b>
          </article>
          <article>
            <span>Удержания</span>
            <b>{money(totals.deductions)}</b>
          </article>
          <article>
            <span>К выплате</span>
            <b>{money(totals.payable)}</b>
          </article>
        </section>
        <form className="panel formGrid" onSubmit={save}>
          <b>{editing ? "Редактирование черновика" : "Новое начисление"}</b>
          <div className="formRow">
            <select
              required
              disabled={!!editing}
              value={employee}
              onChange={(e) => setEmployee(e.target.value)}
            >
              {employees
                .filter((x) => x.active)
                .map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.profiles?.full_name || "Сотрудник"}
                  </option>
                ))}
            </select>
            <input
              required
              disabled={!!editing}
              type="month"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            />
            <label>
              Оклад
              <input
                required
                type="number"
                min="0"
                value={base}
                onChange={(e) => setBase(+e.target.value)}
              />
            </label>
            <label>
              Премия
              <input
                type="number"
                min="0"
                value={bonus}
                onChange={(e) => setBonus(+e.target.value)}
              />
            </label>
            <label>
              Удержания
              <input
                type="number"
                min="0"
                value={deductions}
                onChange={(e) => setDeductions(+e.target.value)}
              />
            </label>
          </div>
          <textarea
            maxLength={500}
            placeholder="Комментарий"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="formRow">
            <button className="primary" disabled={busy}>
              {busy
                ? "Сохранение…"
                : editing
                  ? "Сохранить изменения"
                  : "Начислить"}
            </button>
            {editing && (
              <button type="button" onClick={reset}>
                Отмена
              </button>
            )}
          </div>
        </form>
        <article className="posterPanel tablePanel">
          <table>
            <thead>
              <tr>
                <th>Сотрудник</th>
                <th>Период</th>
                <th>Оклад</th>
                <th>Премия</th>
                <th>Удержания</th>
                <th>К выплате</th>
                <th>Статус</th>
                <th>Комментарий</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => (
                <tr key={x.id}>
                  <td>
                    <b>{x.employee_name}</b>
                  </td>
                  <td>
                    {x.period_start} — {x.period_end}
                  </td>
                  <td>{money(x.base_salary)}</td>
                  <td>{money(x.bonus)}</td>
                  <td>{money(x.deductions)}</td>
                  <td>
                    <b>{money(x.base_salary + x.bonus - x.deductions)}</b>
                  </td>
                  <td>
                    <span
                      className={
                        "documentStatus " +
                        (x.status === "paid"
                          ? "approved"
                          : x.status === "draft"
                            ? "pending_review"
                            : "posted")
                      }
                    >
                      {statusNames[x.status] || x.status}
                    </span>
                    {x.paid_at && (
                      <small className="cellHint">
                        {new Date(x.paid_at).toLocaleString("ru-RU")}
                      </small>
                    )}
                  </td>
                  <td>{x.note || "—"}</td>
                  <td>
                    {x.status === "draft" && (
                      <>
                        <button
                          onClick={() => {
                            setEditing(x);
                            setEmployee(x.membership_id);
                            setPeriod(x.period_start.slice(0, 7));
                            setBase(x.base_salary);
                            setBonus(x.bonus);
                            setDeductions(x.deductions);
                            setNote(x.note || "");
                          }}
                        >
                          Изменить
                        </button>{" "}
                        <button onClick={() => remove(x)}>Удалить</button>{" "}
                      </>
                    )}{" "}
                    {x.status !== "paid" && (
                      <button
                        className={x.status === "approved" ? "primary" : ""}
                        onClick={() => advance(x)}
                      >
                        {x.status === "draft"
                          ? "Утвердить"
                          : "Отметить выплату"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={9}>Начислений по выбранным фильтрам нет.</td>
                </tr>
              )}
            </tbody>
          </table>
        </article>
      </section>
    </main>
  );
}
