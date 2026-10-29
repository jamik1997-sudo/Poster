"use client";
import PosCashMovement from "@/components/PosCashMovement";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getContext } from "@/lib/api";
import { cacheGet, cacheSet, enqueue, flushQueue, queueSize, Queued } from "@/lib/offline";
type Product = {
  id: string;
  name: string;
  price: number;
  barcode?: string | null;
  parent_product_id?: string | null;
};
type Customer = { id: string; name: string; phone?: string | null };
type Certificate = {
  id: string;
  code: string;
  current_balance: number;
  active: boolean;
  expires_at?: string | null;
};
type Setup = {
  locations: { id: string; name: string }[];
  warehouses: { id: string; name: string; location_id: string }[];
  open_shifts: { id: string; location_id: string }[];
};
type ReceiptSettings = {
  receipt: {
    paper_width: number;
    show_logo: boolean;
    footer: string;
    print_automatically: boolean;
  };
};
export default function Pos() {
  const [products, setProducts] = useState<Product[]>([]),
    [customers, setCustomers] = useState<Customer[]>([]),
    [certificates, setCertificates] = useState<Certificate[]>([]),
    [certificate, setCertificate] = useState(""),
    [customer, setCustomer] = useState(""),
    [cart, setCart] = useState<Record<string, number>>({}),
    [q, setQ] = useState(""),
    [org, setOrg] = useState(""),
    [setup, setSetup] = useState<Setup | null>(null),
    [receipt, setReceipt] = useState<ReceiptSettings["receipt"]>({
      paper_width: 80,
      show_logo: true,
      footer: "Спасибо за покупку!",
      print_automatically: true,
    }),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [discountPercent, setDiscountPercent] = useState(0),
    [method, setMethod] = useState("cash"),
    [cashAmount, setCashAmount] = useState(0),
    [lastReceipt, setLastReceipt] = useState<number | null>(null),
    [tools, setTools] = useState(false);
  const router = useRouter();
  async function sync() {
    if (!org) return;
    const left = await flushQueue((x: Queued) =>
      api(x.path, x.organizationId, x.init),
    );
    if (left === 0) setMessage("Offline-операции синхронизированы");
  }
  useEffect(() => {
    const fn = () => sync();
    window.addEventListener("online", fn);
    return () => window.removeEventListener("online", fn);
  }, [org]);
  useEffect(() => {
    getContext()
      .then(async (c) => {
        setOrg(c.organization_id);
        const [p, s, cfg, clients, certs] = await Promise.all([
          api<Product[]>("/api/products", c.organization_id),
          api<Setup>("/api/setup", c.organization_id),
          api<ReceiptSettings>("/api/settings", c.organization_id),
          api<Customer[]>("/api/customers", c.organization_id),
          api<Certificate[]>("/api/certificates", c.organization_id),
        ]);
        setProducts(p);
        setSetup(s);
        setReceipt(cfg.receipt);
        setCustomers(clients);
        setCertificates(
          certs.filter(
            (x) =>
              x.active &&
              (!x.expires_at || new Date(x.expires_at) >= new Date()),
          ),
        );
        localStorage.setItem("poster-last-org",c.organization_id);
        await cacheSet("pos:"+c.organization_id,{products:p,setup:s,receipt:cfg.receipt,customers:clients,certificates:certs});
      })
      .catch(async() => {const organizationId=localStorage.getItem("poster-last-org");if(!organizationId)return router.replace("/login");const cached=await cacheGet<{products:Product[];setup:Setup;receipt:ReceiptSettings["receipt"];customers:Customer[];certificates:Certificate[]}>("pos:"+organizationId);if(!cached)return router.replace("/login");setOrg(organizationId);setProducts(cached.products);setSetup(cached.setup);setReceipt(cached.receipt);setCustomers(cached.customers);setCertificates(cached.certificates.filter(x=>x.active&&(!x.expires_at||new Date(x.expires_at)>=new Date())));setMessage("Нет интернета: загружены локальные данные")});
  }, [router]);
  const list = products.filter(
    (p) => !products.some(v=>v.parent_product_id===p.id) && (
      p.name.toLowerCase().includes(q.toLowerCase()) ||
      (p.barcode || "").includes(q)),
  );
  const subtotal = useMemo(
    () => products.reduce((s, p) => s + (cart[p.id] || 0) * p.price, 0),
    [products, cart],
  );
  const discount = Math.min(
    subtotal,
    Math.round((subtotal * discountPercent) / 100),
  );
  const total = subtotal - discount;
  const change = (id: string, d: number) =>
    setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) + d) }));
  async function pay() {
    if (!setup || !org || !total) return;
    setBusy(true);
    setMessage("");
    try {
      const location = setup.locations[0];
      if (!location) throw new Error("Нет торговой точки");
      const warehouse =
        setup.warehouses.find((w) => w.location_id === location.id) ||
        setup.warehouses[0];
      if (!warehouse) throw new Error("Нет склада");
      let shift = setup.open_shifts.find((s) => s.location_id === location.id);
      if (!shift)
        shift = await api<{ id: string; location_id: string }>(
          "/api/shifts",
          org,
          {
            method: "POST",
            body: JSON.stringify({
              organization_id: org,
              location_id: location.id,
              opening_cash: 0,
            }),
          },
        );
      const lines = products
        .filter((p) => cart[p.id])
        .map((p) => ({ product_id: p.id, quantity: cart[p.id], discount: 0 }));
      const payments =
        method === "mixed"
          ? [
              { method: "cash", amount: Math.min(total, cashAmount) },
              { method: "card", amount: Math.max(0, total - cashAmount) },
            ].filter((x) => x.amount > 0)
          : [{ method, amount: total }];
      if (method === "other" && !certificate)
        throw new Error("Выберите сертификат");
      const init = {
        method: "POST",
        body: JSON.stringify({
          organization_id: org,
          location_id: location.id,
          warehouse_id: warehouse.id,
          shift_id: shift.id,
          customer_id: customer || null,
          certificate_id: method === "other" ? certificate : null,
          discount,
          lines,
          payments,
        }),
      };
      if (!navigator.onLine) {
        await enqueue("/api/sales", org, init);
        setCart({});
        setMessage(
          "Нет интернета: чек сохранён в очередь (" + (await queueSize()) + ")",
        );
        return;
      }
      const sale = await api<{ receipt_no: number }>("/api/sales", org, {
        ...init,
        headers: { "Idempotency-Key": crypto.randomUUID() },
      });
      setCart({});
      setDiscountPercent(0);
      setCustomer("");
      setCertificate("");
      setLastReceipt(sale.receipt_no);
      setMessage("Чек №" + sale.receipt_no + " успешно оплачен");
      if (receipt.print_automatically) setTimeout(() => window.print(), 150);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка оплаты");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main
      className="pos"
      style={
        { "--receipt-width": receipt.paper_width + "mm" } as React.CSSProperties
      }
    >
      <section className="posCatalog">
        <div className="posTop">
          <div>
            <b className="posLogo">P</b>
            <strong>Касса</strong>
          </div>
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Поиск или штрихкод..."
          />
          <button onClick={() => setTools((v) => !v)}>☰</button>
        </div>
        {tools && (
          <div className="posTools">
            <button onClick={() => router.push("/cafe/orders")}>Заказы</button>
            <button onClick={() => router.push("/cafe/tables")}>
              Карта зала
            </button>
            <button onClick={() => router.push("/sales")}>Архив чеков</button>
            <button onClick={() => router.push("/inventory?tab=inventory")}>
              Инвентаризация
            </button>
            <button onClick={() => router.push("/inventory?tab=supply")}>
              Поставка
            </button>
            <button
              onClick={() =>
                setMessage("Команда открытия денежного ящика отправлена")
              }
            >
              Открыть денежный ящик
            </button>
            <button onClick={() => router.push("/reports?view=shifts")}>
              Отчёт по смене
            </button>
            <button onClick={() => router.push("/dashboard")}>
              Админ-панель
            </button>
          </div>
        )}
        <div className="cats">
          <button className="active">Все товары</button>
          <button disabled>{products.length} позиций</button>
        </div>
        <div className="products">
          {list.map((p) => (
            <button
              className="product"
              onClick={() => change(p.id, 1)}
              key={p.id}
            >
              <span>▦</span>
              <b>{p.name}</b>
              <small>{p.price.toLocaleString("ru-RU")} сум</small>
            </button>
          ))}
        </div>
      </section>
      <aside className="cart">
        <div className="cartHead"><PosCashMovement/>
          <div>
            {receipt.show_logo && <b className="posLogo receiptLogo">P</b>}
            <h2>Новый заказ</h2>
            <small>{setup?.locations[0]?.name || "Подключение..."}</small>
          </div>
          <button onClick={sync}>⟳</button>
        </div>
        <div className="cartLines">
          {products
            .filter((p) => cart[p.id])
            .map((p) => (
              <div className="line" key={p.id}>
                <div>
                  <b>{p.name}</b>
                  <small>{p.price.toLocaleString("ru-RU")} сум</small>
                </div>
                <div className="qty">
                  <button onClick={() => change(p.id, -1)}>−</button>
                  <b>{cart[p.id]}</b>
                  <button onClick={() => change(p.id, 1)}>+</button>
                </div>
                <strong>
                  {((cart[p.id] || 0) * p.price).toLocaleString("ru-RU")}
                </strong>
              </div>
            ))}
          {subtotal === 0 && (
            <div className="empty">
              <span>🧾</span>
              <b>Чек пока пуст</b>
              <p>{message || "Нажмите на товар, чтобы добавить его"}</p>
            </div>
          )}
        </div>
        <div className="cartBottom">
          {message && (
            <p>
              {message}
              {lastReceipt && (
                <button onClick={() => window.print()}> Печать</button>
              )}
            </p>
          )}
          <div className="paymentOptions">
            <label>
              Клиент
              <select
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
              >
                <option value="">Без клиента</option>
                {customers.map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                    {x.phone ? ` · ${x.phone}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Скидка %
              <input
                type="number"
                min="0"
                max="100"
                value={discountPercent}
                onChange={(e) =>
                  setDiscountPercent(
                    Math.min(100, Math.max(0, +e.target.value)),
                  )
                }
              />
            </label>
            <label>
              Оплата
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                <option value="cash">Наличные</option>
                <option value="card">Карта</option>
                <option value="mixed">Смешанная</option>
                <option value="other">Сертификат</option>
              </select>
            </label>
            {method === "mixed" && (
              <label>
                Наличными
                <input
                  type="number"
                  min="0"
                  max={total}
                  value={cashAmount}
                  onChange={(e) => setCashAmount(+e.target.value)}
                />
              </label>
            )}
            {method === "other" && (
              <label>
                Сертификат
                <select required value={certificate} onChange={(e) => setCertificate(e.target.value)}>
                  <option value="">Выберите</option>
                  {certificates.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.code} · {item.current_balance.toLocaleString("ru-RU")} сум
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="totals">
            <span>
              Сумма <b>{subtotal.toLocaleString("ru-RU")} сум</b>
            </span>
            <span>
              Скидка <b>{discount.toLocaleString("ru-RU")} сум</b>
            </span>
            <strong>
              Итого <b>{total.toLocaleString("ru-RU")} сум</b>
            </strong>
          </div>
          <p className="receiptFooter">{receipt.footer}</p>
          <button className="pay" disabled={!total || busy} onClick={pay}>
            {busy ? "Проведение..." : "Оплатить"}{" "}
            <b>{total.toLocaleString("ru-RU")} сум</b>
          </button>
        </div>
      </aside>
    </main>
  );
}
