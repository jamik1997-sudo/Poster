"use client";
import { FormEvent, Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import ProductVariants from "@/components/ProductVariants";
import ModifierManager from "@/components/ModifierManager";
import ProductPhotoEditor from "@/components/ProductPhotoEditor";
import StatisticsImport from "@/components/StatisticsImport";
import { Sidebar } from "@/components/Sidebar";
import { api, apiBlob, apiUpload, getContext } from "@/lib/api";
type ProductType = "product" | "dish" | "ingredient" | "semi_finished";
type P = {
  id: string;
  name: string;
  price: number;
  cost: number;
  barcode?: string;
  category_id?: string;
  unit: string;
  active: boolean;
  product_type: ProductType;
  parent_product_id?: string | null;
  variant_name?: string | null;
  workshop_id?: string | null;
  is_weighted?: boolean;
  exclude_discounts?: boolean;
  tax_rate?: number;
  tax_name?: string;
  image_url?: string | null;
  photo_attached?: boolean;
};
type C = { id: string; name: string; category_type?: string };
const addNames: Record<ProductType, string> = {
  product: "Добавить товар",
  dish: "Добавить техкарту",
  ingredient: "Добавить ингредиент",
  semi_finished: "Добавить полуфабрикат",
};
const names: Record<ProductType, string> = {
  product: "Товар",
  dish: "Тех. карта",
  ingredient: "Ингредиент",
  semi_finished: "Полуфабрикат",
};
function CatalogPage() {
  const params = useSearchParams(),
    fixedType = (params.get("type") || "product") as ProductType,
    categoryView = params.get("view")?.includes("categories"),
    createMode = params.get("create");
  const [workshops, setWorkshops] = useState<{ id: string; name: string }[]>(
      [],
    ),
    [workshop, setWorkshop] = useState(""),
    [weighted, setWeighted] = useState(false),
    [excluded, setExcluded] = useState(false),
    [taxRate, setTaxRate] = useState("0"),
    [taxName, setTaxName] = useState("НДС");
  const [saving, setSaving] = useState(false);
  const [variantParent, setVariantParent] = useState<P | null>(null);
  const [categoryFilter, setCategoryFilter] = useState(""),
    [activeFilter, setActiveFilter] = useState("active"),
    [expanded, setExpanded] = useState<Record<string, boolean>>({}),
    [showBarcode, setShowBarcode] = useState(true),
    [showType, setShowType] = useState(false);
  const [posterImport, setPosterImport] = useState(false);
  const [org, setOrg] = useState(""),
    [items, setItems] = useState<P[]>([]),
    [cats, setCats] = useState<C[]>([]),
    [search, setSearch] = useState(params.get("search") || ""),
    [filter, setFilter] = useState<ProductType | "">(fixedType || ""),
    [editing, setEditing] = useState<P | null>(null),
    [showForm, setShowForm] = useState(false);
  const [name, setName] = useState(""),
    [price, setPrice] = useState(""),
    [cost, setCost] = useState(""),
    [barcode, setBarcode] = useState(""),
    [unit, setUnit] = useState("pcs"),
    [kind, setKind] = useState<ProductType>(fixedType || "product"),
    [cat, setCat] = useState(""),
    [catName, setCatName] = useState(""),
    [msg, setMsg] = useState("");
  async function load(o: string) {
    try {
      const [p, c, w] = await Promise.all([
        api<P[]>("/api/products?include_inactive=true", o),
        api<C[]>("/api/categories", o),
        api<{ id: string; name: string }[]>("/api/menu/workshops", o),
      ]);
      setItems(p);
      setCats(c);
      setWorkshops(w);
    } catch (error) {
      setMsg(
        error instanceof Error
          ? error.message
          : "Не удалось выполнить действие. Повторите попытку.",
      );
    }
  }
  useEffect(() => {
    getContext()
      .then((c) => {
        setOrg(c.organization_id);
        return load(c.organization_id);
      })
      .catch(() => setMsg("Требуется вход"));
  }, []);
  useEffect(() => {
    setFilter(fixedType || "");
    setKind(fixedType || "product");
  }, [fixedType]);
  useEffect(() => {
    if (createMode === "product") {
      setEditing(null);
      setVariantParent(null);
      setKind("product");
      setShowForm(true);
    }
  }, [createMode]);
  const catalogItems = useMemo(() => {
    const childCounts = new Map<string, number>();
    for (const item of items)
      if (item.parent_product_id)
        childCounts.set(
          item.parent_product_id,
          (childCounts.get(item.parent_product_id) || 0) + 1,
        );
    const seen = new Set<string>();
    return items.filter((item) => {
      if (item.parent_product_id) return true;
      const signature = [
        item.name.trim().toLocaleLowerCase("ru-RU"),
        item.product_type,
        item.category_id || "",
        item.unit,
        item.barcode || "",
        item.price,
        item.cost,
        item.workshop_id || "",
        childCounts.get(item.id) || 0,
      ].join("|");
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    });
  }, [items]);
  const hiddenDuplicates = items.length - catalogItems.length;
  const shown = useMemo(() => {
    const q = search.toLowerCase().trim();
    return catalogItems.filter(
      (x) =>
        (activeFilter === "all" || x.active === (activeFilter === "active")) &&
        (!filter || x.product_type === filter) &&
        (!categoryFilter || (x.category_id || "none") === categoryFilter) &&
        (x.name.toLowerCase().includes(q) ||
          (x.barcode || "").toLowerCase().includes(q)),
    );
  }, [catalogItems, filter, search, categoryFilter, activeFilter]);
  const children = (id: string) =>
    catalogItems.filter((p) => p.parent_product_id === id);
  const displayed = shown.filter(
    (p) =>
      !p.parent_product_id ||
      !items.some((b) => b.id === p.parent_product_id) ||
      expanded[p.parent_product_id] ||
      !!search ||
      !!categoryFilter,
  );
  const units: Record<string, string> = {
    pcs: "шт",
    kg: "кг",
    g: "г",
    l: "л",
    ml: "мл",
  };
  function reset() {
    setWorkshop("");
    setWeighted(false);
    setExcluded(false);
    setTaxRate("0");
    setTaxName("НДС");
    setVariantParent(null);
    setName("");
    setPrice("");
    setCost("");
    setBarcode("");
    setUnit("pcs");
    setCat("");
    setKind(fixedType || "product");
    setEditing(null);
    setShowForm(false);
  }
  function addVariant(p: P) {
    reset();
    setVariantParent(p);
    setKind(p.product_type);
    setCat(p.category_id || "");
    setUnit(p.unit);
    setShowForm(true);
  }
  function edit(p: P) {
    setWorkshop(p.workshop_id || "");
    setWeighted(!!p.is_weighted);
    setExcluded(!!p.exclude_discounts);
    setTaxRate(String(p.tax_rate || 0));
    setTaxName(p.tax_name || "НДС");
    setVariantParent(null);
    setEditing(p);
    setName(p.parent_product_id ? p.variant_name || p.name : p.name);
    setPrice(String(p.price));
    setCost(String(p.cost));
    setBarcode(p.barcode || "");
    setUnit(p.unit);
    setCat(p.category_id || "");
    setKind(p.product_type);
    setShowForm(true);
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const body = {
        organization_id: org,
        name,
        ...(variantParent
          ? { parent_product_id: variantParent.id, variant_name: name }
          : editing?.parent_product_id
            ? { variant_name: name }
            : {}),
        price: +price,
        cost: +cost,
        barcode: barcode || null,
        unit,
        category_id: cat || null,
        product_type: kind,
        workshop_id: workshop || null,
        is_weighted: weighted,
        exclude_discounts: excluded,
        tax_rate: +taxRate,
        tax_name: taxName,
      };
      let saved: P;
      if (editing)
        saved = await api<P>("/api/products/" + editing.id, org, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
      else
        saved = await api<P>("/api/products", org, {
          method: "POST",
          body: JSON.stringify(body),
        });
      setMsg(editing ? "Позиция обновлена" : "Позиция добавлена");
      if (!editing && !variantParent) {
        setEditing(saved);
        setShowForm(true);
      } else reset();
      await load(org);
    } catch (error) {
      setMsg(
        error instanceof Error
          ? error.message
          : "Не удалось выполнить действие. Повторите попытку.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function exportExcel() {
    try {
      const { blob, filename } = await apiBlob(
        "/api/catalog/export" + (filter ? "?product_type=" + filter : ""),
        org,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setMsg("Каталог экспортирован в Excel");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Ошибка экспорта");
    }
  }
  async function importExcel(file?: File) {
    if (!file) return;
    if (
      !confirm(
        "Импорт обновит строки с ID и добавит новые позиции. Продолжить?",
      )
    )
      return;
    try {
      const result = await apiUpload<{ imported: number }>(
        "/api/catalog/import",
        org,
        file,
      );
      setMsg("Импорт завершён: " + result.imported + " позиций");
      await load(org);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Ошибка импорта");
    }
  }
  async function disable(p: P) {
    try {
      if (
        !confirm(
          `Скрыть «${p.name}»${children(p.id).length ? " и все его варианты" : ""} из меню?`,
        )
      )
        return;
      await api("/api/products/" + p.id, org, {
        method: "PATCH",
        body: JSON.stringify({ organization_id: org, active: false }),
      });
      await load(org);
    } catch (error) {
      setMsg(
        error instanceof Error
          ? error.message
          : "Не удалось выполнить действие. Повторите попытку.",
      );
    }
  }
  async function restore(p: P) {
    try {
      await api("/api/products/" + p.id, org, {
        method: "PATCH",
        body: JSON.stringify({ organization_id: org, active: true }),
      });
      setMsg("Позиция восстановлена");
      await load(org);
    } catch (error) {
      setMsg(
        error instanceof Error
          ? error.message
          : "Не удалось восстановить позицию",
      );
    }
  }
  async function renameCategory(c: C) {
    const value = prompt("Новое название категории", c.name)?.trim();
    if (!value || value === c.name) return;
    try {
      await api("/api/categories/" + c.id, org, {
        method: "PATCH",
        body: JSON.stringify({
          organization_id: org,
          name: value,
          category_type: c.category_type || "product",
        }),
      });
      setMsg("Категория обновлена");
      await load(org);
    } catch (error) {
      setMsg(
        error instanceof Error
          ? error.message
          : "Не удалось изменить категорию",
      );
    }
  }
  async function addCat(e: FormEvent) {
    try {
      e.preventDefault();
      if (!catName.trim()) return;
      await api("/api/categories", org, {
        method: "POST",
        body: JSON.stringify({
          organization_id: org,
          name: catName.trim(),
          category_type:
            params.get("view") === "ingredient-categories" ||
            fixedType === "ingredient"
              ? "ingredient"
              : "product",
        }),
      });
      setCatName("");
      setMsg("Категория создана");
      await load(org);
    } catch (error) {
      setMsg(
        error instanceof Error
          ? error.message
          : "Не удалось выполнить действие. Повторите попытку.",
      );
    }
  }
  return (
    <main className="shell">
      <Sidebar />
      <section className="content posterContent">
        <header className="posterHeader">
          <div>
            <h1>
              {categoryView
                ? "Категории"
                : fixedType
                  ? {
                      product: "Товары",
                      dish: "Технологические карты",
                      ingredient: "Ингредиенты",
                      semi_finished: "Полуфабрикаты",
                    }[fixedType]
                  : "Товары"}
            </h1>
            <p>
              {categoryView
                ? `${cats.length} категорий`
                : `${shown.length} активных позиций`}
              {hiddenDuplicates > 0
                ? ` · ${hiddenDuplicates} дублей объединено`
                : ""}
            </p>
          </div>
          <div className="headerActions">
            <details className="columnChooser">
              <summary>Столбцы</summary>
              <label>
                <input
                  type="checkbox"
                  checked={showType}
                  onChange={(e) => setShowType(e.target.checked)}
                />{" "}
                Тип
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={showBarcode}
                  onChange={(e) => setShowBarcode(e.target.checked)}
                />{" "}
                Штрихкод
              </label>
            </details>
            <button className="ghostButton" onClick={exportExcel}>
              Экспорт
            </button>
            <button className="ghostButton" onClick={() => window.print()}>
              Печать
            </button>
            <input
              id="catalog-import-excel"
              hidden
              type="file"
              accept=".xlsx,.xlsm"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                importExcel(file);
              }}
            />
            <button
              className="ghostButton"
              onClick={() =>
                document.getElementById("catalog-import-excel")?.click()
              }
            >
              Импорт Excel
            </button>
            {!categoryView && fixedType === "product" ? (
              <Link className="primary" href="/catalog/new">
                Добавить
              </Link>
            ) : (
              <button
                className="primary"
                onClick={() => {
                  reset();
                  setShowForm(true);
                }}
              >
                {categoryView ? "Добавить категорию" : addNames[fixedType]}
              </button>
            )}
          </div>
        </header>
        <div className="toolbar">
          <button onClick={() => setPosterImport(true)}>
            Импорт из Poster
          </button>
        </div>
        {posterImport && org && (
          <StatisticsImport
            mode="menu"
            section={
              categoryView
                ? "ingredient_categories"
                : fixedType === "ingredient"
                  ? "ingredients"
                  : fixedType === "semi_finished"
                    ? "semi_finished"
                    : fixedType === "dish"
                      ? "dishes"
                      : "products"
            }
            org={org}
            onClose={() => setPosterImport(false)}
            onImported={() => load(org)}
          />
        )}
        {msg && <div className="toast">{msg}</div>}
        {!categoryView && (
          <>
            <div className="toolbar">
              <div className="searchBox">
                ⌕
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Название или штрихкод"
                />
              </div>
              <select
                className="filterButton"
                value={filter}
                onChange={(e) => setFilter(e.target.value as ProductType | "")}
              >
                <option value="">Все типы</option>
                {Object.entries(names).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                className="filterButton"
                aria-label="Категория"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="">Все категории</option>
                {cats
                  .filter((c) =>
                    catalogItems.some(
                      (p) =>
                        (!filter || p.product_type === filter) &&
                        p.category_id === c.id,
                    ),
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                <option value="none">Без категории</option>
              </select>
              <select
                className="filterButton"
                aria-label="Статус"
                value={activeFilter}
                onChange={(e) => setActiveFilter(e.target.value)}
              >
                <option value="active">Активные</option>
                <option value="inactive">Скрытые</option>
                <option value="all">Все</option>
              </select>
              <button
                onClick={() => {
                  setSearch("");
                  setCategoryFilter("");
                  setActiveFilter("active");
                  setFilter(fixedType);
                }}
              >
                Сбросить
              </button>
            </div>
            <article className="posterPanel tablePanel">
              <div className="resultCount">
                {shown.length} позиций · {displayed.length} строк
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Название</th>
                    {showType && <th>Тип</th>}
                    <th>Категория</th>
                    {showBarcode && <th>Штрихкод</th>}
                    <th>Себестоимость без НДС</th>
                    <th>Цена</th>
                    <th>Наценка</th>
                    <th>Статус</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {displayed.map((p) => {
                    const price = children(p.id).length
                      ? Math.min(...children(p.id).map((v) => v.price))
                      : p.price;
                    const markup =
                      p.cost > 0
                        ? Math.round((price / p.cost - 1) * 100)
                        : null;
                    return (
                      <tr key={p.id}>
                        <td>
                          <b>{p.name}</b>
                          <small className="cellHint">
                            {p.parent_product_id ? "Модификация · " : ""}
                            {units[p.unit] || p.unit}
                          </small>
                          {children(p.id).length > 0 && (
                            <button
                              aria-expanded={!!expanded[p.id]}
                              onClick={() =>
                                setExpanded((v) => ({ ...v, [p.id]: !v[p.id] }))
                              }
                            >
                              {expanded[p.id]
                                ? "Скрыть варианты"
                                : "Варианты: " + children(p.id).length}
                            </button>
                          )}
                        </td>
                        {showType && <td>{names[p.product_type]}</td>}
                        <td>
                          {cats.find((c) => c.id === p.category_id)?.name ||
                            "Без категории"}
                        </td>
                        {showBarcode && <td>{p.barcode || "—"}</td>}
                        <td>{p.cost.toLocaleString("ru-RU")} UZS</td>
                        <td>
                          {children(p.id).length ? "от " : ""}
                          {price.toLocaleString("ru-RU")} UZS
                        </td>
                        <td>
                          {markup === null
                            ? "—"
                            : markup.toLocaleString("ru-RU") + "%"}
                        </td>
                        <td>
                          <span
                            className={`documentStatus ${p.active ? "approved" : "cancelled"}`}
                          >
                            {p.active ? "Активен" : "Скрыт"}
                          </span>
                        </td>
                        <td>
                          {p.active &&
                            !p.parent_product_id &&
                            ["product", "dish"].includes(p.product_type) && (
                              <button onClick={() => addVariant(p)}>
                                + Вариант
                              </button>
                            )}{" "}
                          <button onClick={() => edit(p)}>Ред.</button>{" "}
                          {p.active ? (
                            <button onClick={() => disable(p)}>Скрыть</button>
                          ) : (
                            <button onClick={() => restore(p)}>
                              Восстановить
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {displayed.length === 0 && (
                <p className="empty">
                  Товары не найдены. Измените поиск или фильтры.
                </p>
              )}
            </article>
          </>
        )}
        {categoryView && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Категория</th>
                  <th>Позиций</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {cats
                  .filter(
                    (c) =>
                      (c.category_type || "product") ===
                      (params.get("view") === "ingredient-categories" ||
                      fixedType === "ingredient"
                        ? "ingredient"
                        : "product"),
                  )
                  .map((c) => (
                    <tr key={c.id}>
                      <td>
                        <b>{c.name}</b>
                      </td>
                      <td>
                        {items.filter((p) => p.category_id === c.id).length}
                      </td>
                      <td>
                        <button onClick={() => renameCategory(c)}>
                          Переименовать
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </article>
        )}
        {showForm && (
          <div
            className="drawerBackdrop"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) reset();
            }}
          >
            <form
              className="editorDrawer formGrid"
              onSubmit={categoryView ? addCat : save}
            >
              <div className="panelTitle">
                <b>
                  {categoryView
                    ? "Новая категория"
                    : variantParent
                      ? "Новый вариант: " + variantParent.name
                      : editing
                        ? "Редактирование позиции"
                        : addNames[fixedType]}
                </b>
                <button type="button" onClick={reset}>
                  ×
                </button>
              </div>
              {categoryView ? (
                <input
                  autoFocus
                  required
                  placeholder="Название категории"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                />
              ) : (
                <>
                  <label>
                    {variantParent || editing?.parent_product_id
                      ? "Название варианта (например, 0.5 л)"
                      : "Название"}
                    <input
                      autoFocus
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label>
                    Тип
                    <select
                      disabled={!!variantParent || !!editing?.parent_product_id}
                      value={kind}
                      onChange={(e) => setKind(e.target.value as ProductType)}
                    >
                      {Object.entries(names).map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="formRow">
                    <label>
                      Цена
                      <input
                        required
                        type="number"
                        min="0"
                        value={price}
                        onChange={(e) => setPrice(e.target.value)}
                      />
                    </label>
                    <label>
                      Себестоимость
                      <input
                        type="number"
                        min="0"
                        value={cost}
                        onChange={(e) => setCost(e.target.value)}
                      />
                    </label>
                  </div>
                  <label>
                    Штрихкод
                    <input
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                    />
                  </label>
                  <label>
                    Единица
                    <select
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                    >
                      <option value="pcs">шт</option>
                      <option value="kg">кг</option>
                      <option value="g">г</option>
                      <option value="l">л</option>
                      <option value="ml">мл</option>
                    </select>
                  </label>
                  <label>
                    Категория
                    <select
                      disabled={!!variantParent || !!editing?.parent_product_id}
                      value={cat}
                      onChange={(e) => setCat(e.target.value)}
                    >
                      <option value="">Без категории</option>
                      {cats
                        .filter(
                          (c) =>
                            (c.category_type || "product") ===
                            (params.get("view") === "ingredient-categories" ||
                            kind === "ingredient" ||
                            kind === "semi_finished"
                              ? "ingredient"
                              : "product"),
                        )
                        .map((x) => (
                          <option value={x.id} key={x.id}>
                            {x.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <fieldset
                    disabled={!!variantParent || !!editing?.parent_product_id}
                  >
                    <label>
                      Цех
                      <select
                        value={workshop}
                        onChange={(e) => setWorkshop(e.target.value)}
                      >
                        <option value="">Без цеха</option>
                        {workshops.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={weighted}
                        onChange={(e) => setWeighted(e.target.checked)}
                      />{" "}
                      Весовой товар / дробное количество
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={excluded}
                        onChange={(e) => setExcluded(e.target.checked)}
                      />{" "}
                      Исключить из скидок
                    </label>
                    <div className="formRow">
                      <label>
                        Название налога
                        <input
                          maxLength={40}
                          value={taxName}
                          onChange={(e) => setTaxName(e.target.value)}
                        />
                      </label>
                      <label>
                        Ставка, % (включена в цену)
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step=".01"
                          value={taxRate}
                          onChange={(e) => setTaxRate(e.target.value)}
                        />
                      </label>
                    </div>
                  </fieldset>
                  {editing && !editing.parent_product_id && (
                    <ProductPhotoEditor
                      org={org}
                      productId={editing.id}
                      initialUrl={editing.image_url}
                      attached={editing.photo_attached}
                      onSaved={() => load(org)}
                    />
                  )}
                  {editing &&
                    !editing.parent_product_id &&
                    ["product", "dish"].includes(editing.product_type) && (
                      <>
                        <ProductVariants
                          org={org}
                          parentId={editing.id}
                          variants={children(editing.id)}
                          onChanged={() => load(org)}
                        />
                        <ModifierManager
                          org={org}
                          products={items}
                          productId={editing.id}
                          onChanged={() => void load(org)}
                        />
                      </>
                    )}
                </>
              )}
              <button className="primary" disabled={saving}>
                {saving ? "Сохранение…" : editing ? "Сохранить" : "Создать"}
              </button>
            </form>
          </div>
        )}
      </section>
    </main>
  );
}
export default function Page() {
  return (
    <Suspense>
      <CatalogPage />
    </Suspense>
  );
}
