"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import StockJournal from "@/components/StockJournal";
import StockDocumentImport, {
  type StockDraft,
} from "@/components/StockDocumentImport";
import { Sidebar } from "@/components/Sidebar";
import { api, apiBlob, apiUpload, getContext } from "@/lib/api";
type Product = { id: string; name: string };
type StockProduct = Product & {
  unit: string;
  barcode?: string;
  product_type: string;
  cost: number;
  price: number;
  categories?: { name: string };
};
type Stock = {
  warehouse: { id: string; name: string };
  items: { quantity: number; products: StockProduct }[];
};
type Setup = { warehouses: { id: string; name: string }[] };
type Line = {
  product_id: string;
  quantity: number;
  unit_cost: number;
  name: string;
};
type Movement = {
  id: string;
  movement_type: string;
  quantity: number;
  unit_cost: number;
  created_at: string;
  note?: string;
  products: { name: string };
  warehouses: { name: string };
};
type Supplier = { id: string; name: string; phone?: string; note?: string };
type InventoryDoc = {
  id: string;
  status: string;
  note?: string;
  created_at: string;
  rejection_reason?: string;
  warehouses?: { name: string };
  inventory_items: {
    expected_qty: number;
    actual_qty: number;
    products: { name: string; unit: string };
  }[];
};
const labels: Record<string, string> = {
  balances: "Остатки",
  supply: "Поставки",
  moving: "Перемещения",
  waste: "Списания",
  history: "Отчёт по движению",
  inventory: "Инвентаризации",
  suppliers: "Поставщики",
};
const typeName: Record<string, string> = {
  product: "Товар",
  dish: "Тех. карта",
  ingredient: "Ингредиент",
  semi_finished: "Полуфабрикат",
};
function InventoryPage() {
  const searchParams = useSearchParams(),
    router = useRouter();
  const tab = searchParams.get("tab") || "balances";
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [creating, setCreating] = useState(false),
    [journalVersion, setJournalVersion] = useState(0);
  const [showDocumentImport, setShowDocumentImport] = useState(false),
    [supplier, setSupplier] = useState(""),
    [historyImport, setHistoryImport] = useState(false);
  const [busy, setBusy] = useState(false),
    [category, setCategory] = useState("");
  const [org, setOrg] = useState(""),
    [role, setRole] = useState(""),
    [products, setProducts] = useState<Product[]>([]),
    [stock, setStock] = useState<Stock[]>([]),
    [setup, setSetup] = useState<Setup>({ warehouses: [] }),
    [movements, setMovements] = useState<Movement[]>([]),
    [suppliers, setSuppliers] = useState<Supplier[]>([]),
    [inventories, setInventories] = useState<InventoryDoc[]>([]);
  const [warehouse, setWarehouse] = useState(""),
    [destination, setDestination] = useState(""),
    [product, setProduct] = useState(""),
    [qty, setQty] = useState(1),
    [cost, setCost] = useState(0),
    [lines, setLines] = useState<Line[]>([]),
    [note, setNote] = useState(""),
    [msg, setMsg] = useState(""),
    [search, setSearch] = useState(""),
    [type, setType] = useState(""),
    [supplierName, setSupplierName] = useState(""),
    [supplierPhone, setSupplierPhone] = useState("");
  async function load(o: string) {
    const [p, s, u, m, sp, iv] = await Promise.all([
      api<Product[]>("/api/products", o),
      api<Stock[]>("/api/stock", o),
      api<Setup>("/api/setup", o),
      api<Movement[]>("/api/stock/movements", o),
      api<Supplier[]>("/api/suppliers", o),
      api<InventoryDoc[]>("/api/stock/inventories", o),
    ]);
    setProducts(p);
    setStock(s);
    setSetup(u);
    setMovements(m);
    setSuppliers(sp);
    setInventories(iv);
    if (!warehouse && u.warehouses[0]) setWarehouse(u.warehouses[0].id);
  }
  useEffect(() => {
    getContext()
      .then((c) => {
        setOrg(c.organization_id);
        setRole(c.role);
        return load(c.organization_id);
      })
      .catch((e) =>
        setMsg(
          e instanceof Error && e.message !== "NO_ORGANIZATION"
            ? e.message
            : "Не удалось определить фирму. Войдите повторно.",
        ),
      );
  }, []);

  function add() {
    const p = products.find((x) => x.id === product);
    if (
      !p ||
      !Number.isFinite(qty) ||
      qty < 0 ||
      (tab !== "inventory" && qty === 0)
    )
      return;
    setLines((x) => [
      ...x.filter((v) => v.product_id !== product),
      { product_id: product, quantity: qty, unit_cost: cost, name: p.name },
    ]);
    setProduct("");
    setQty(1);
    setCost(0);
  }
  function expectedQuantity(productId: string) {
    return Number(
      stock
        .find((entry) => entry.warehouse.id === warehouse)
        ?.items.find((item) => item.products.id === productId)?.quantity || 0,
    );
  }
  async function submit() {
    if (busy || !lines.length || !warehouse) return;
    if (tab === "moving" && (!destination || destination === warehouse)) {
      setMsg("Выберите другой склад назначения");
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const path =
        tab === "supply"
          ? "/api/stock/receipts"
          : tab === "inventory"
            ? "/api/stock/inventory"
            : "/api/stock/operations";
      const body =
        tab === "supply"
          ? {
              organization_id: org,
              warehouse_id: warehouse,
              supplier_id: supplier || null,
              note,
              items: lines.map(({ product_id, quantity, unit_cost }) => ({
                product_id,
                quantity,
                unit_cost,
              })),
            }
          : tab === "inventory"
            ? {
                organization_id: org,
                warehouse_id: warehouse,
                note,
                items: lines.map((x) => ({
                  product_id: x.product_id,
                  actual_qty: x.quantity,
                })),
              }
            : {
                organization_id: org,
                operation: tab === "moving" ? "transfer" : "writeoff",
                warehouse_id: warehouse,
                destination_warehouse_id: tab === "moving" ? destination : null,
                note,
                items: lines.map((x) => ({
                  product_id: x.product_id,
                  quantity: x.quantity,
                })),
              };
      await api(
        correcting ? "/api/stock/documents/" + correcting + "/replace" : path,
        org,
        { method: "POST", body: JSON.stringify(body) },
      );
      setLines([]);
      setNote("");
      setCreating(false);
      setCorrecting(null);
      setJournalVersion((v) => v + 1);
      setMsg(
        tab === "inventory"
          ? "Инвентаризация отправлена менеджеру на проверку"
          : labels[tab] + ": документ проведён",
      );
      await load(org);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Не удалось провести документ");
    } finally {
      setBusy(false);
    }
  }
  async function addSupplier() {
    if (!supplierName) return;
    await api("/api/suppliers", org, {
      method: "POST",
      body: JSON.stringify({
        organization_id: org,
        name: supplierName,
        phone: supplierPhone || null,
      }),
    });
    setSupplierName("");
    setSupplierPhone("");
    await load(org);
  }
  async function reviewInventory(id: string, approve: boolean) {
    const reason = approve ? null : prompt("Причина отклонения");
    if (!approve && reason === null) return;
    await api("/api/stock/inventory/" + id + "/review", org, {
      method: "POST",
      body: JSON.stringify({ organization_id: org, approve, reason }),
    });
    setMsg(
      approve
        ? "Инвентаризация подтверждена, остатки обновлены"
        : "Инвентаризация отклонена",
    );
    await load(org);
  }
  const balanceRows = stock
    .filter((s) => !warehouse || s.warehouse.id === warehouse)
    .flatMap((s) => s.items.map((i) => ({ ...i, warehouse: s.warehouse.name })))
    .filter(
      (i) =>
        i.products.name.toLowerCase().includes(search.toLowerCase()) &&
        (!type || i.products.product_type === type) &&
        (!category || i.products.categories?.name === category),
    );
  async function exportDocuments() {
    try {
      const r = await apiBlob(
        tab === "history"
          ? "/api/stock/movements/export"
          : "/api/stock/files/" + tab + "/export",
        org,
      );
      const url = URL.createObjectURL(r.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = r.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Ошибка экспорта");
    }
  }
  function applyDraft(d: StockDraft) {
    if (
      lines.length &&
      !confirm("Заменить строки текущего черновика данными из файла?")
    )
      return;
    setWarehouse(d.warehouse_id);
    setDestination(d.destination_warehouse_id || "");
    setSupplier(d.supplier_id || "");
    setNote(d.note);
    setLines(d.lines);
    setCorrecting(d.replace_id || null);
    setCreating(true);
    setShowDocumentImport(false);
    setMsg(
      "Черновик заполнен. Проверьте строки перед проведением. Повторное проведение создаст новую операцию.",
    );
  }
  async function exportRows() {
    try {
      const { blob, filename } = await apiBlob("/api/stock/export", org);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setMsg("Остатки экспортированы в Excel");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Ошибка экспорта");
    }
  }
  async function importRows(file?: File) {
    if (!file) return;
    if (!confirm("Заменить остатки значениями из Excel?")) return;
    try {
      const result = await apiUpload<{ imported: number }>(
        "/api/stock/import",
        org,
        file,
      );
      setMsg("Импорт завершён: обновлено " + result.imported + " строк");
      await load(org);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Ошибка импорта");
    }
  }
  async function exportSuppliers() {
    try {
      const { blob, filename } = await apiBlob("/api/suppliers/export", org);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setMsg("Поставщики экспортированы в Excel");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Ошибка экспорта");
    }
  }
  async function importSuppliers(file?: File) {
    if (!file) return;
    if (
      !confirm(
        "Импорт обновит поставщиков с ID и добавит новые строки. Продолжить?",
      )
    )
      return;
    try {
      const result = await apiUpload<{ imported: number }>(
        "/api/suppliers/import",
        org,
        file,
      );
      setMsg("Импорт завершён: " + result.imported + " поставщиков");
      await load(org);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Ошибка импорта");
    }
  }
  return (
    <main className="shell">
      <Sidebar />
      <section className="content posterContent">
        <header className="posterHeader">
          <div>
            <h1>{labels[tab]}</h1>
          </div>
          <div className="headerActions">
            {["supply", "moving", "waste", "inventory"].includes(tab) && (
              <button
                className="primary"
                onClick={() => {
                  if (
                    lines.length &&
                    !confirm(
                      "Начать новый документ и очистить текущий черновик?",
                    )
                  )
                    return;
                  setLines([]);
                  setNote("");
                  setCorrecting(null);
                  setCreating(true);
                }}
              >
                Добавить
              </button>
            )}
            {["supply", "moving", "waste", "inventory", "history"].includes(
              tab,
            ) && (
              <>
                <button
                  className="ghostButton"
                  disabled={!org}
                  onClick={exportDocuments}
                >
                  Экспорт Excel
                </button>
                <button
                  className="ghostButton"
                  disabled={!org}
                  onClick={() =>
                    tab === "history"
                      ? setHistoryImport((v) => !v)
                      : setShowDocumentImport(true)
                  }
                >
                  Импорт Excel
                </button>
              </>
            )}
            {tab === "balances" && (
              <>
                <button className="ghostButton" onClick={exportRows}>
                  Экспорт Excel
                </button>
                <input
                  id="inventory-import-excel"
                  hidden
                  type="file"
                  accept=".xlsx,.xlsm"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    importRows(file);
                  }}
                />
                <button
                  className="ghostButton"
                  onClick={() =>
                    document.getElementById("inventory-import-excel")?.click()
                  }
                >
                  Импорт Excel
                </button>
              </>
            )}
            {tab === "suppliers" && (
              <>
                <button className="ghostButton" onClick={exportSuppliers}>
                  Экспорт Excel
                </button>
                <input
                  id="suppliers-import-excel"
                  hidden
                  type="file"
                  accept=".xlsx,.xlsm"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    importSuppliers(file);
                  }}
                />
                <button
                  className="ghostButton"
                  onClick={() =>
                    document.getElementById("suppliers-import-excel")?.click()
                  }
                >
                  Импорт Excel
                </button>
              </>
            )}
          </div>
        </header>
        {msg && (
          <div
            className={
              msg.toLowerCase().includes("не удалось") ||
              msg.includes("Войдите")
                ? "loginError"
                : "toast"
            }
            role="status"
          >
            {msg}
          </div>
        )}
        <nav className="moduleTabs">
          {Object.entries(labels).map(([k, v]) => (
            <button
              className={tab === k ? "active" : ""}
              onClick={() => {
                if (
                  lines.length &&
                  !confirm(
                    "Перейти в другой раздел? Несохранённые строки будут очищены.",
                  )
                )
                  return;
                setLines([]);
                setNote("");
                setCreating(false);
                setCorrecting(null);
                router.push(
                  k === "balances" ? "/inventory" : "/inventory?tab=" + k,
                );
              }}
              key={k}
            >
              {v}
            </button>
          ))}
        </nav>
        {tab === "balances" && (
          <>
            <div className="toolbar">
              <div className="searchBox">
                ⌕
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Поиск"
                />
              </div>
              <select
                className="filterButton"
                value={warehouse}
                onChange={(e) => setWarehouse(e.target.value)}
              >
                {setup.warehouses.map((w) => (
                  <option value={w.id} key={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <select
                className="filterButton"
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="">Тип</option>
                {Object.entries(typeName).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                aria-label="Категория"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">Все категории</option>
                {Array.from(
                  new Set(
                    stock
                      .flatMap((s) =>
                        s.items.map((i) => i.products.categories?.name),
                      )
                      .filter((x): x is string => !!x),
                  ),
                ).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <button
                onClick={() => {
                  setSearch("");
                  setType("");
                  setCategory("");
                }}
              >
                Сбросить фильтры
              </button>
            </div>
            <article className="posterPanel tablePanel">
              <div className="resultCount">
                Найдено позиций: {balanceRows.length}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Название</th>
                    <th>Тип</th>
                    <th>Категория</th>
                    <th>Остатки</th>
                    <th>Себестоимость</th>
                    <th>Сумма</th>
                    <th>Лимит</th>
                  </tr>
                </thead>
                <tbody>
                  {balanceRows.map((i) => (
                    <tr key={i.products.id}>
                      <td>
                        <b>{i.products.name}</b>
                      </td>
                      <td>
                        {typeName[i.products.product_type] ||
                          i.products.product_type}
                      </td>
                      <td>{i.products.categories?.name || "—"}</td>
                      <td>
                        {i.quantity} {i.products.unit}
                      </td>
                      <td>{i.products.cost.toLocaleString("ru-RU")} UZS</td>
                      <td>
                        {(i.quantity * i.products.cost).toLocaleString("ru-RU")}{" "}
                        UZS
                      </td>
                      <td>0 {i.products.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="pagination">
                <button disabled>‹</button>
                <span>Страница 1 из 1</span>
                <button disabled>›</button>
              </div>
            </article>
          </>
        )}
        {["supply", "moving", "waste", "inventory"].includes(tab) &&
          !creating && (
            <StockJournal
              key={tab}
              org={org}
              section={tab}
              warehouses={setup.warehouses}
              role={role}
              version={journalVersion}
              onCopy={applyDraft}
              onReviewed={() => {
                setJournalVersion((v) => v + 1);
                void load(org);
              }}
            />
          )}
        {["supply", "moving", "waste", "inventory"].includes(tab) &&
          creating && (
            <>
              <div className="toolbar">
                <b>
                  {correcting ? "Исправление документа" : "Новый документ"}:{" "}
                  {labels[tab]}
                </b>
                <button onClick={() => setCreating(false)}>
                  Вернуться к списку
                </button>
              </div>
              <article className="panel formGrid">
                <div className="formRow">
                  <select
                    value={warehouse}
                    onChange={(e) => setWarehouse(e.target.value)}
                  >
                    {setup.warehouses.map((w) => (
                      <option value={w.id} key={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  {tab === "moving" && (
                    <select
                      value={destination}
                      onChange={(e) => setDestination(e.target.value)}
                    >
                      <option value="">Склад назначения</option>
                      {setup.warehouses
                        .filter((w) => w.id !== warehouse)
                        .map((w) => (
                          <option value={w.id} key={w.id}>
                            {w.name}
                          </option>
                        ))}
                    </select>
                  )}
                  {tab === "supply" && (
                    <select
                      aria-label="Поставщик"
                      value={supplier}
                      onChange={(e) => setSupplier(e.target.value)}
                    >
                      <option value="">Без поставщика</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    value={product}
                    onChange={(e) => setProduct(e.target.value)}
                  >
                    <option value="">Товар</option>
                    {products.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <label>
                    {tab === "inventory" ? "Фактический остаток" : "Количество"}
                    <input
                      aria-label={
                        tab === "inventory"
                          ? "Фактический остаток"
                          : "Количество"
                      }
                      type="number"
                      min={tab === "inventory" ? 0 : 0.001}
                      step="0.001"
                      value={qty}
                      onChange={(e) => setQty(+e.target.value)}
                      placeholder={tab === "inventory" ? "Факт" : "Количество"}
                    />
                  </label>
                  {tab === "supply" && (
                    <input
                      type="number"
                      min="0"
                      value={cost}
                      onChange={(e) => setCost(+e.target.value)}
                      placeholder="Себестоимость"
                    />
                  )}
                  <button onClick={add}>Добавить строку</button>
                </div>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Комментарий к документу"
                />
              </article>
              <article className="panel">
                <table>
                  <thead>
                    <tr>
                      <th>Товар</th>
                      {tab === "inventory" && <th>Учётный остаток</th>}
                      <th>{tab === "inventory" ? "Факт" : "Количество"}</th>
                      {tab === "inventory" && <th>Разница</th>}
                      {tab === "supply" && <th>Себестоимость</th>}
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((x) => {
                      const expected = expectedQuantity(x.product_id);
                      const difference = x.quantity - expected;
                      return <tr key={x.product_id}>
                        <td>{x.name}</td>
                        {tab === "inventory" && <td>{expected}</td>}
                        <td>{x.quantity}</td>
                        {tab === "inventory" && <td className={difference > 0 ? "positiveValue" : difference < 0 ? "negativeValue" : ""}>{difference > 0 ? "+" : ""}{difference}</td>}
                        {tab === "supply" && (
                          <td>{x.unit_cost.toLocaleString("ru-RU")}</td>
                        )}
                        <td>
                          <button
                            onClick={() =>
                              setLines((v) =>
                                v.filter((i) => i.product_id !== x.product_id),
                              )
                            }
                          >
                            Удалить
                          </button>
                        </td>
                      </tr>;
                    })}
                  </tbody>
                </table>
                <button
                  className="primary"
                  disabled={
                    busy || !lines.length || (tab === "moving" && !destination)
                  }
                  onClick={submit}
                >
                  {busy
                    ? "Сохранение…"
                    : tab === "inventory"
                      ? "Отправить менеджеру"
                      : "Провести документ"}
                </button>
              </article>
            </>
          )}
        {tab === "history" && (
          <article className="panel">
            <table>
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Операция</th>
                  <th>Склад</th>
                  <th>Товар</th>
                  <th>Количество</th>
                  <th>Комментарий</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td>{new Date(m.created_at).toLocaleString("ru-RU")}</td>
                    <td>
                      {(
                        {
                          receipt: "Поставка",
                          sale: "Продажа",
                          transfer: "Перемещение",
                          writeoff: "Списание",
                          inventory: "Инвентаризация",
                          production: "Производство",
                          refund: "Возврат",
                        } as Record<string, string>
                      )[m.movement_type] || m.movement_type}
                    </td>
                    <td>{m.warehouses.name}</td>
                    <td>{m.products.name}</td>
                    <td>{m.quantity}</td>
                    <td>{m.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        )}
        {tab === "suppliers" && (
          <>
            <article className="panel formRow">
              <input
                placeholder="Название поставщика"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
              />
              <input
                placeholder="Телефон"
                value={supplierPhone}
                onChange={(e) => setSupplierPhone(e.target.value)}
              />
              <button className="primary" onClick={addSupplier}>
                Добавить поставщика
              </button>
            </article>
            <article className="panel">
              <table>
                <thead>
                  <tr>
                    <th>Название</th>
                    <th>Телефон</th>
                    <th>Комментарий</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <b>{s.name}</b>
                      </td>
                      <td>{s.phone || "—"}</td>
                      <td>{s.note || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </article>
          </>
        )}
        {historyImport && tab === "history" && (
          <article className="panel">
            <p>
              Движение формируется из проведённых документов. Выберите вид
              документа для импорта:
            </p>
            {["supply", "moving", "waste", "inventory"].map((k) => (
              <button
                key={k}
                onClick={() => {
                  setHistoryImport(false);
                  router.push("/inventory?tab=" + k);
                  setShowDocumentImport(true);
                }}
              >
                {labels[k]}
              </button>
            ))}
          </article>
        )}
        {showDocumentImport &&
          org &&
          ["supply", "moving", "waste", "inventory"].includes(tab) && (
            <StockDocumentImport
              key={tab}
              org={org}
              section={tab}
              warehouse={warehouse}
              destination={destination}
              onClose={() => setShowDocumentImport(false)}
              onDraft={applyDraft}
            />
          )}
      </section>
    </main>
  );
}
export default function Page() {
  return (
    <Suspense>
      <InventoryPage />
    </Suspense>
  );
}
