"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { StockDraft } from "@/components/StockDocumentImport";
type Item = {
  product_id: string;
  name: string;
  unit: string;
  quantity: number;
  unit_cost: number;
  expected_qty?: number;
};
type Doc = {
  id: string;
  created_at: string;
  submitted_at?: string;
  reviewed_at?: string;
  cancelled_at?: string;
  status: string;
  warehouse_id: string;
  warehouse_name: string;
  destination_warehouse_id?: string;
  destination_name?: string;
  supplier_id?: string;
  supplier_name?: string;
  note?: string;
  rejection_reason?: string;
  cancellation_reason?: string;
  created_by_name?: string;
  reviewed_by_name?: string;
  items: Item[];
};
type Result = { total: number; rows: Doc[] };
const statuses: Record<string, string> = {
  posted: "Проведён",
  draft: "Черновик",
  cancelled: "Отменён",
  pending_review: "На проверке",
  approved: "Подтверждена",
  rejected: "Отклонена",
};
export default function StockJournal({
  org,
  section,
  warehouses,
  role,
  version,
  onCopy,
  onReviewed,
}: {
  org: string;
  section: string;
  warehouses: { id: string; name: string }[];
  role: string;
  version: number;
  onCopy: (d: StockDraft) => void;
  onReviewed: () => void;
}) {
  const [data, setData] = useState<Result>({ total: 0, rows: [] }),
    [search, setSearch] = useState(""),
    [warehouse, setWarehouse] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [status, setStatus] = useState(""),
    [offset, setOffset] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [detail, setDetail] = useState<Doc | null>(null);
  async function load(page = 0, reset = false) {
    if (!org) return;
    setBusy(true);
    setError("");
    try {
      const q = new URLSearchParams({
        search: reset ? "" : search,
        status: reset ? "" : status,
        offset: String(page),
      });
      if (!reset) {
        if (warehouse) q.set("warehouse_id", warehouse);
        if (from) q.set("date_from", from);
        if (to) q.set("date_to", to);
      }
      setData(
        await api<Result>("/api/stock/journal/" + section + "?" + q, org),
      );
      setOffset(page);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось загрузить документы",
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setDetail(null);
    setSearch("");
    setWarehouse("");
    setFrom("");
    setTo("");
    setStatus("");
    void load(0, true);
  }, [org, section, version]);
  async function review(d: Doc, approve: boolean) {
    const reason = approve ? null : prompt("Укажите причину отклонения");
    if (!approve && !reason?.trim()) {
      if (reason !== null) setError("Укажите причину отклонения");
      return;
    }
    setBusy(true);
    try {
      await api("/api/stock/inventory/" + d.id + "/review", org, {
        method: "POST",
        body: JSON.stringify({
          organization_id: org,
          approve,
          reason: reason?.trim() || null,
        }),
      });
      setDetail(null);
      onReviewed();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось обработать документ",
      );
    } finally {
      setBusy(false);
    }
  }
  async function cancel(d: Doc) {
    const reason = prompt(
      "Причина отмены. Остатки будут восстановлены обратными движениями.",
    );
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await api(
        (section === "inventory"
          ? "/api/stock/inventory/"
          : "/api/stock/documents/") +
          d.id +
          "/cancel",
        org,
        {
          method: "POST",
          body: JSON.stringify({ organization_id: org, reason: reason.trim() }),
        },
      );
      setDetail(null);
      onReviewed();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отменить документ");
    } finally {
      setBusy(false);
    }
  }
  function copy(d: Doc, correct = false) {
    onCopy({
      replace_id: correct ? d.id : undefined,
      key: d.id,
      warehouse_id: d.warehouse_id,
      destination_warehouse_id: d.destination_warehouse_id || null,
      supplier_id: d.supplier_id || null,
      note: d.note || "",
      lines: d.items.map((i) => ({
        product_id: i.product_id,
        name: i.name,
        quantity: Number(i.quantity),
        unit_cost: Number(i.unit_cost),
      })),
    });
    setDetail(null);
  }
  return (
    <section aria-label="Журнал документов">
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          void load(0);
        }}
      >
        <input
          aria-label="Поиск документов"
          placeholder="Номер, товар, поставщик, комментарий"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Склад"
          value={warehouse}
          onChange={(e) => setWarehouse(e.target.value)}
        >
          <option value="">Все склады</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <label>
          С{" "}
          <input
            aria-label="Дата с"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          По{" "}
          <input
            aria-label="Дата по"
            type="date"
            min={from}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <select
          aria-label="Статус"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">Все статусы</option>
          {(section === "inventory"
            ? ["pending_review", "approved", "rejected", "cancelled"]
            : ["posted", "draft", "cancelled"]
          ).map((s) => (
            <option key={s} value={s}>
              {statuses[s]}
            </option>
          ))}
        </select>
        <button disabled={busy}>Применить</button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setSearch("");
            setWarehouse("");
            setFrom("");
            setTo("");
            setStatus("");
            void load(0, true);
          }}
        >
          Сбросить
        </button>
        <button type="button" onClick={() => window.print()}>
          Печать
        </button>
      </form>
      {error && (
        <p role="alert" className="loginError">
          {error}
        </p>
      )}
      {busy && <p role="status">Загрузка…</p>}
      <article className="posterPanel tablePanel">
        <table>
          <thead>
            <tr>
              <th>№</th>
              <th>Дата</th>
              <th>Склад</th>
              {section === "supply" && <th>Поставщик</th>}
              {section === "moving" && <th>Склад назначения</th>}
              <th>Товары</th>
              <th>{section === "inventory" ? "Результат" : "Сумма"}</th>
              <th>Статус</th>
              <th>Комментарий</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((d) => {
              const delta = d.items.reduce(
                (n, i) =>
                  n +
                  (Number(i.quantity) - Number(i.expected_qty || 0)) *
                    Number(i.unit_cost),
                0,
              );
              return (
                <tr key={d.id}>
                  <td>
                    <button onClick={() => setDetail(d)}>
                      {d.id.slice(0, 8)}
                    </button>
                  </td>
                  <td>{new Date(d.created_at).toLocaleString("ru-RU")}</td>
                  <td>{d.warehouse_name}</td>
                  {section === "supply" && <td>{d.supplier_name || "—"}</td>}
                  {section === "moving" && <td>{d.destination_name || "—"}</td>}
                  <td>
                    {d.items
                      .slice(0, 2)
                      .map((i) => i.name)
                      .join(", ")}
                    {d.items.length > 2 ? " и ещё " + (d.items.length - 2) : ""}
                  </td>
                  <td
                    className={
                      section === "inventory"
                        ? delta > 0
                          ? "positiveValue"
                          : delta < 0
                            ? "negativeValue"
                            : ""
                        : ""
                    }
                  >
                    {section === "inventory"
                      ? (delta > 0 ? "+" : "") +
                        delta.toLocaleString("ru-RU") +
                        " сум"
                      : d.items
                          .reduce(
                            (n, i) =>
                              n + Number(i.quantity) * Number(i.unit_cost),
                            0,
                          )
                          .toLocaleString("ru-RU") + " сум"}
                  </td>
                  <td>
                    <span className={"documentStatus " + d.status}>
                      {statuses[d.status] || d.status}
                    </span>
                  </td>
                  <td>{d.note || "—"}</td>
                  <td>
                    <button onClick={() => setDetail(d)}>Детали</button>
                  </td>
                </tr>
              );
            })}
            {!busy && !data.rows.length && (
              <tr>
                <td colSpan={10}>
                  Ничего не найдено. Измените фильтры или добавьте документ.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="pagination">
          <span>
            {data.total ? offset + 1 : 0}–{Math.min(offset + 50, data.total)} из{" "}
            {data.total}
          </span>
          <button
            disabled={busy || offset === 0}
            onClick={() => load(Math.max(0, offset - 50))}
          >
            Назад
          </button>
          <button
            disabled={busy || offset + 50 >= data.total}
            onClick={() => load(offset + 50)}
          >
            Далее
          </button>
        </div>
      </article>
      {detail && (
        <div className="drawerBackdrop">
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Детали документа"
            className="editorDrawer formGrid inventoryDetail"
          >
            <div className="panelTitle">
              <div>
                <h2>Документ {detail.id.slice(0, 8)}</h2>
                <span className={"documentStatus " + detail.status}>
                  {statuses[detail.status] || detail.status}
                </span>
              </div>
              <button aria-label="Закрыть" onClick={() => setDetail(null)}>
                ×
              </button>
            </div>
            <div className="documentMeta">
              <p>
                <b>Создан</b>
                <span>
                  {new Date(detail.created_at).toLocaleString("ru-RU")}
                </span>
              </p>
              <p>
                <b>Склад</b>
                <span>
                  {detail.warehouse_name}
                  {detail.destination_name
                    ? " → " + detail.destination_name
                    : ""}
                </span>
              </p>
              {detail.created_by_name && (
                <p>
                  <b>Автор</b>
                  <span>{detail.created_by_name}</span>
                </p>
              )}
              {detail.reviewed_at && (
                <p>
                  <b>Проверен</b>
                  <span>
                    {new Date(detail.reviewed_at).toLocaleString("ru-RU")}
                    {detail.reviewed_by_name
                      ? " · " + detail.reviewed_by_name
                      : ""}
                  </span>
                </p>
              )}
            </div>
            {detail.supplier_name && <p>Поставщик: {detail.supplier_name}</p>}
            <table>
              <thead>
                <tr>
                  <th>Товар</th>
                  {section === "inventory" && (
                    <>
                      <th>Учёт</th>
                      <th>Факт</th>
                      <th>Разница</th>
                      <th>Сумма</th>
                    </>
                  )}{" "}
                  {section !== "inventory" && <th>Кол-во</th>}
                  {section === "supply" && <th>Цена</th>}
                </tr>
              </thead>
              <tbody>
                {detail.items.map((i) => {
                  const diff = Number(i.quantity) - Number(i.expected_qty || 0);
                  return (
                    <tr key={i.product_id}>
                      <td>{i.name}</td>
                      {section === "inventory" && (
                        <>
                          <td>
                            {i.expected_qty} {i.unit}
                          </td>
                          <td>
                            {i.quantity} {i.unit}
                          </td>
                          <td
                            className={
                              diff > 0
                                ? "positiveValue"
                                : diff < 0
                                  ? "negativeValue"
                                  : ""
                            }
                          >
                            {diff > 0 ? "+" : ""}
                            {diff}
                          </td>
                          <td>
                            {(diff * Number(i.unit_cost)).toLocaleString(
                              "ru-RU",
                            )}{" "}
                            сум
                          </td>
                        </>
                      )}
                      {section !== "inventory" && (
                        <td>
                          {i.quantity} {i.unit}
                        </td>
                      )}
                      {section === "supply" && <td>{i.unit_cost}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {error && (
              <p role="alert" className="loginError">
                {error}
              </p>
            )}
            <p>{detail.note || "Без комментария"}</p>
            {detail.rejection_reason && (
              <p className="decisionReason">
                <b>Причина отклонения</b>
                {detail.rejection_reason}
              </p>
            )}
            {detail.cancellation_reason && (
              <p className="decisionReason">
                <b>Причина отмены</b>
                {detail.cancellation_reason}
              </p>
            )}
            {section === "inventory" &&
              detail.status === "pending_review" &&
              ["owner", "admin", "manager"].includes(role) && (
                <div className="formRow">
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => review(detail, true)}
                  >
                    Подтвердить и обновить остатки
                  </button>
                  <button disabled={busy} onClick={() => review(detail, false)}>
                    Отклонить
                  </button>
                </div>
              )}
            {section === "inventory" &&
              ["approved", "pending_review", "draft"].includes(detail.status) &&
              ["owner", "admin", "manager"].includes(role) && (
                <button disabled={busy} onClick={() => cancel(detail)}>
                  Отменить инвентаризацию
                </button>
              )}
            {section !== "inventory" &&
              detail.status === "posted" &&
              ["owner", "admin", "manager", "storekeeper"].includes(role) && (
                <>
                  <button disabled={busy} onClick={() => copy(detail, true)}>
                    Исправить
                  </button>
                  <button disabled={busy} onClick={() => cancel(detail)}>
                    Отменить документ
                  </button>
                </>
              )}
            <button onClick={() => copy(detail)}>Создать копию</button>
            <small>
              Копия откроется как новый документ. Проведение выполняется
              отдельно.
            </small>
          </section>
        </div>
      )}
    </section>
  );
}
