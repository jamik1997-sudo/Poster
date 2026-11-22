"use client";
import { FormEvent, useEffect, useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import PosterReport from "@/components/PosterReport";
import { api, apiBlob, getContext } from "@/lib/api";
type Account = {
  id: string;
  name: string;
  account_type: string;
  opening_balance: number;
  balance: number;
  active: boolean;
};
type Category = { id: string; name: string; kind: string };
type Movement = {
  id: string;
  movement_type: string;
  amount: number;
  category?: string;
  note?: string;
  account_id?: string;
  created_at: string;
  status: string;
  transfer_id?: string;
  stock_document_id?: string;
  shift_id?: string;
};
type Payable = {
  id: string;
  created_at: string;
  suppliers?: { name: string };
  total: number;
  paid: number;
  remaining: number;
};
const money = (v: number) => v.toLocaleString("ru-RU") + " сум";
export default function FinanceWorkspace({
  view,
  startCreating = false,
}: {
  view: "accounts" | "transactions";
  startCreating?: boolean;
}) {
  const [operation, setOperation] = useState<"normal" | "transfer" | "supply">(
      "normal",
    ),
    [movementEdit, setMovementEdit] = useState<Movement | null>(null),
    [destination, setDestination] = useState(""),
    [documentId, setDocumentId] = useState(""),
    [payables, setPayables] = useState<Payable[]>([]),
    [requestId, setRequestId] = useState("");
  const [editing, setEditing] = useState<Account | null>(null);
  const [org, setOrg] = useState(""),
    [source, setSource] = useState(startCreating ? "live" : "poster"),
    [show, setShow] = useState(startCreating),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [accounts, setAccounts] = useState<Account[]>([]),
    [rows, setRows] = useState<Movement[]>([]),
    [categories, setCategories] = useState<Category[]>([]),
    [name, setName] = useState(""),
    [type, setType] = useState("cash"),
    [balance, setBalance] = useState("0"),
    [kind, setKind] = useState("expense"),
    [amount, setAmount] = useState(""),
    [account, setAccount] = useState(""),
    [category, setCategory] = useState(""),
    [note, setNote] = useState(""),
    [offset, setOffset] = useState(0),
    [from, setFrom] = useState(
      new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10),
    ),
    [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  async function load(o = org, page = offset) {
    if (!o) return;
    try {
      const movementPath = `/api/finance/movements?offset=${page}&date_from=${from}&date_to=${to}`;
      const [a, c, m, p] = await Promise.all([
        api<Account[]>("/api/finance/accounts", o),
        api<Category[]>("/api/finance/categories", o),
        view === "transactions"
          ? api<Movement[]>(movementPath, o)
          : Promise.resolve([]),
        api<Payable[]>("/api/finance/payables", o),
      ]);
      setPayables(p);
      setAccounts(a);
      setCategories(c);
      setRows(m);
      setOffset(page);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Не удалось загрузить данные",
      );
    }
  }
  useEffect(() => {
    getContext()
      .then((c) => {
        setOrg(c.organization_id);
        void load(c.organization_id, 0);
      })
      .catch(() => setMessage("Требуется вход"));
  }, [view]);
  const createLabel =
    view === "accounts" ? "Добавить счёт" : "Добавить транзакцию";
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !org) return;
    setBusy(true);
    setMessage("");
    try {
      if (view === "accounts") {
        await api(
          editing
            ? "/api/finance/accounts/" + editing.id
            : "/api/finance/accounts",
          org,
          {
            method: editing ? "PATCH" : "POST",
            body: JSON.stringify({
              organization_id: org,
              name: name.trim(),
              account_type: type,
              ...(!editing ? { opening_balance: +balance } : {}),
            }),
          },
        );
        setName("");
        setBalance("0");
      } else {
        const endpoint =
          operation === "transfer"
            ? "/api/finance/transfers"
            : operation === "supply"
              ? "/api/finance/supply-payments"
              : "/api/finance/movements" +
                (movementEdit ? "/" + movementEdit.id : "");
        const payload =
          operation === "transfer"
            ? {
                organization_id: org,
                source_account_id: account,
                destination_account_id: destination,
                amount: +amount,
                note: note || null,
                request_id: requestId,
              }
            : operation === "supply"
              ? {
                  organization_id: org,
                  document_id: documentId,
                  account_id: account,
                  amount: +amount,
                  note: note || null,
                }
              : {
                  organization_id: org,
                  movement_type: kind,
                  amount: +amount,
                  account_id: account || null,
                  category: category || null,
                  note: note || null,
                };
        await api(endpoint, org, {
          method: movementEdit ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        });
        setAmount("");
        setNote("");
      }
      setShow(false);
      setEditing(null);
      setMessage(
        view === "accounts"
          ? editing
            ? "Счёт сохранён"
            : "Счёт создан"
          : "Транзакция проведена",
      );
      await load(org, 0);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }
  async function toggleAccount(a: Account) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/finance/accounts/" + a.id, org, {
        method: "PATCH",
        body: JSON.stringify({ organization_id: org, active: !a.active }),
      });
      await load(org, 0);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Не удалось изменить статус");
    } finally {
      setBusy(false);
    }
  }
  function newEntry() {
    setOperation("normal");
    setMovementEdit(null);
    setAmount("");
    setNote("");
    setAccount("");
    setCategory("");
    setRequestId(crypto.randomUUID());
    setEditing(null);
    setName("");
    setType("cash");
    setBalance("0");
    setShow(true);
  }
  async function cancelMovement(m: Movement) {
    const reason = prompt(
      m.transfer_id
        ? "Отменить обе проводки перевода. Укажите причину:"
        : "Причина отмены операции:",
    );
    if (!reason?.trim() || busy) return;
    setBusy(true);
    try {
      await api("/api/finance/movements/" + m.id + "/cancel", org, {
        method: "POST",
        body: JSON.stringify({ organization_id: org, reason }),
      });
      await load(org, 0);
      setMessage("Операция отменена");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка отмены");
    } finally {
      setBusy(false);
    }
  }
  function editMovement(m: Movement) {
    newEntry();
    setMovementEdit(m);
    setKind(m.movement_type);
    setAmount(String(m.amount));
    setAccount(m.account_id || "");
    setCategory(m.category || "");
    setNote(m.note || "");
  }
  async function download() {
    try {
      const path =
        view === "accounts"
          ? "/api/finance/accounts/export"
          : `/api/finance/export?date_from=${from}T00:00:00Z&date_to=${to}T23:59:59Z`;
      const r = await apiBlob(path, org);
      const url = URL.createObjectURL(r.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = r.filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Не удалось скачать Excel");
    }
  }
  if (source === "poster")
    return (
      <PosterReport
        section={"finance_" + view}
        actions={
          <>
            <button onClick={() => setSource("live")}>Данные фирмы</button>
            <button
              className="primary"
              onClick={() => {
                setSource("live");
                newEntry();
              }}
            >
              {createLabel}
            </button>
          </>
        }
      />
    );
  return (
    <main className="shell">
      <Sidebar />
      <section className="content posterContent">
        <header className="posterHeader">
          <div>
            <h1>{view === "accounts" ? "Счета" : "Транзакции"}</h1>
            <p>Рабочие данные фирмы · суммы в сумах</p>
          </div>
          <div className="headerActions">
            <button onClick={() => setSource("poster")}>
              Архив Poster / Импорт Excel
            </button>
            <button onClick={download} disabled={!org}>
              Экспорт Excel
            </button>
            {view === "transactions" && (
              <>
                <button
                  onClick={() => {
                    newEntry();
                    setOperation("transfer");
                  }}
                >
                  Перевести между счетами
                </button>
                <button
                  onClick={() => {
                    newEntry();
                    setOperation("supply");
                  }}
                >
                  Оплатить поставку
                </button>
              </>
            )}
            <button className="primary" onClick={newEntry}>
              {createLabel}
            </button>
          </div>
        </header>
        <p>
          Исторические выгрузки Poster доступны в архиве. Балансы ниже учитывают
          начальный остаток и операции, привязанные к счёту.
        </p>
        {message && <p role="status">{message}</p>}
        <div className="toolbar">
          {view === "transactions" && <>
            <input aria-label="Дата с" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input aria-label="Дата по" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
          </>}
          <button onClick={() => load(org, 0)}>Обновить</button>
        </div>
        <article
          className="posterPanel tablePanel"
          style={{ overflowX: "auto" }}
        >
          {view === "accounts" ? (
            <table>
              <thead>
                <tr>
                  <th>Название</th>
                  <th>Тип</th>
                  <th>Начальный остаток</th>
                  <th>Баланс</th>
                  <th>Статус</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td>
                      {a.account_type === "cash"
                        ? "Наличные"
                        : "Банковский счёт"}
                    </td>
                    <td>{money(a.opening_balance)}</td>
                    <td>{money(a.balance)}</td>
                    <td>{a.active ? "Активен" : "В архиве"}</td>
                    <td>
                      <button
                        onClick={() => {
                          setEditing(a);
                          setName(a.name);
                          setType(a.account_type);
                          setBalance(String(a.opening_balance));
                          setShow(true);
                        }}
                      >
                        Редактировать
                      </button>{" "}
                      <button disabled={busy} onClick={() => toggleAccount(a)}>
                        {a.active ? "В архив" : "Восстановить"}
                      </button>
                    </td>
                  </tr>
                ))}
                {!accounts.length && (
                  <tr>
                    <td colSpan={6}>
                      Создайте первый счёт кнопкой «Добавить счёт».
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th>Дата</th>
                    <th>Тип</th>
                    <th>Категория</th>
                    <th>Комментарий</th>
                    <th>Сумма</th>
                    <th>Счёт</th>
                    <th>Статус</th>
                    <th>Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{new Date(r.created_at).toLocaleString("ru-RU")}</td>
                      <td>
                        {r.transfer_id
                          ? "Перевод"
                          : r.stock_document_id
                            ? "Оплата поставки"
                            : r.movement_type === "income"
                              ? "Доход"
                              : "Расход"}
                      </td>
                      <td>{r.category || "—"}</td>
                      <td>{r.note || "—"}</td>
                      <td>
                        {r.movement_type === "expense" ? "−" : "+"}
                        {money(r.amount)}
                      </td>
                      <td>
                        {accounts.find((a) => a.id === r.account_id)?.name ||
                          "Без счёта"}
                      </td>
                      <td>
                        {r.status === "cancelled" ? "Отменена" : "Проведена"}
                      </td>
                      <td>
                        {r.status !== "cancelled" && !r.shift_id && (
                          <>
                            {!r.transfer_id && (
                              <button
                                disabled={busy}
                                onClick={() => editMovement(r)}
                              >
                                Редактировать
                              </button>
                            )}{" "}
                            <button
                              disabled={busy}
                              onClick={() => cancelMovement(r)}
                            >
                              Отменить
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={6}>Операций пока нет.</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <button
                disabled={!offset}
                onClick={() => load(org, Math.max(0, offset - 100))}
              >
                Назад
              </button>
              <button
                disabled={rows.length < 100}
                onClick={() => load(org, offset + 100)}
              >
                Далее
              </button>
            </>
          )}
        </article>
        {show && (
          <div className="drawerBackdrop">
            <form
              role="dialog"
              aria-modal="true"
              aria-label={
                editing
                  ? "Редактировать счёт"
                  : movementEdit
                    ? "Редактировать транзакцию"
                    : operation === "transfer"
                      ? "Перевод между счетами"
                      : operation === "supply"
                        ? "Оплата поставки"
                        : createLabel
              }
              className="editorDrawer formGrid"
              onSubmit={save}
            >
              <div className="panelTitle">
                <h2>
                  {editing
                    ? "Редактировать счёт"
                    : movementEdit
                      ? "Редактировать транзакцию"
                      : operation === "transfer"
                        ? "Перевод между счетами"
                        : operation === "supply"
                          ? "Оплата поставки"
                          : createLabel}
                </h2>
                <button
                  type="button"
                  aria-label="Закрыть"
                  disabled={busy}
                  onClick={() => setShow(false)}
                >
                  ×
                </button>
              </div>
              {view === "accounts" ? (
                <>
                  <label>
                    Название
                    <input
                      required
                      autoFocus
                      maxLength={120}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label>
                    Тип
                    <select
                      value={type}
                      onChange={(e) => setType(e.target.value)}
                    >
                      <option value="cash">Наличные</option>
                      <option value="bank">Банковский счёт</option>
                    </select>
                  </label>
                  <label>
                    Начальный остаток, сум
                    <input
                      required
                      type="number"
                      disabled={!!editing}
                      step="1"
                      value={balance}
                      onChange={(e) => setBalance(e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  {operation === "supply" && (
                    <label>
                      Поставка
                      <select
                        required
                        value={documentId}
                        onChange={(e) => {
                          setDocumentId(e.target.value);
                          setAmount(
                            String(
                              Math.floor(
                                payables.find((p) => p.id === e.target.value)
                                  ?.remaining || 0,
                              ),
                            ),
                          );
                        }}
                      >
                        <option value="">Выберите поставку</option>
                        {payables
                          .filter((p) => p.remaining > 0)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {new Date(p.created_at).toLocaleDateString(
                                "ru-RU",
                              )}{" "}
                              · {p.suppliers?.name || p.id.slice(0, 8)} · долг{" "}
                              {money(p.remaining)}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  {operation === "normal" && (
                    <label>
                      Тип
                      <select
                        value={kind}
                        onChange={(e) => {
                          setKind(e.target.value);
                          setCategory("");
                        }}
                      >
                        <option value="income">Доход</option>
                        <option value="expense">Расход</option>
                      </select>
                    </label>
                  )}
                  <label>
                    Сумма, сум
                    <input
                      required
                      autoFocus
                      type="number"
                      min="1"
                      step="1"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <label>
                    {operation === "transfer" ? "Со счёта" : "Счёт"}
                    <select
                      required={operation !== "normal"}
                      value={account}
                      onChange={(e) => setAccount(e.target.value)}
                    >
                      <option value="">Без счёта</option>
                      {accounts
                        .filter((a) => a.active)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <>
                    {operation === "transfer" && (
                      <label>
                        На счёт
                        <select
                          required
                          value={destination}
                          onChange={(e) => setDestination(e.target.value)}
                        >
                          <option value="">Выберите счёт</option>
                          {accounts
                            .filter((a) => a.active && a.id !== account)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                  </>
                  {operation === "normal" && (
                    <label>
                      Категория
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                      >
                        <option value="">Без категории</option>
                        {categories
                          .filter((c) => c.kind === kind)
                          .map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Комментарий
                    <input
                      maxLength={500}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                </>
              )}
              <button className="primary" disabled={busy || !org}>
                {busy
                  ? "Сохранение…"
                  : view === "accounts"
                    ? "Сохранить"
                    : "Провести"}
              </button>
              {message && <p role="alert">{message}</p>}
            </form>
          </div>
        )}
      </section>
    </main>
  );
}
