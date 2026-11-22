"use client";
import StaffAccessManager from "@/components/StaffAccessManager";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Sidebar } from "@/components/Sidebar";
import { api, getContext } from "@/lib/api";
type Employee = {
  id: string;
  role: string;
  active: boolean;
  job_role_id?: string | null;
  profiles?: { full_name?: string; phone?: string };
  membership_locations: { location_id: string }[];
};
type Setup = { locations: { id: string; name: string }[] };
type Session = {
  session_id: string;
  user_id: string;
  email: string;
  created_at: string;
  updated_at: string;
  aal: string;
  user_agent?: string;
  ip?: string;
};
type JobRole = {
  id: string;
  name: string;
  role_code: string;
  permissions: Record<string, boolean>;
  active: boolean;
};
const roles: Record<string, string> = {
  owner: "Владелец фирмы",
  seller: "Продавец",
  waiter: "Официант",
  cashier: "Кассир",
  admin: "Администратор",
  manager: "Менеджер",
  storekeeper: "Кладовщик",
};
function EmployeesPage() {
  const [jobRoleId, setJobRoleId] = useState("");
  const [editingRole, setEditingRole] = useState<JobRole | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const view = useSearchParams().get("view") || "employees";
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [org, setOrg] = useState(""),
    [list, setList] = useState<Employee[]>([]),
    [setup, setSetup] = useState<Setup>({ locations: [] }),
    [sessions, setSessions] = useState<Session[]>([]),
    [jobRoles, setJobRoles] = useState<JobRole[]>([]),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [name, setName] = useState(""),
    [phone, setPhone] = useState(""),
    [role, setRole] = useState("cashier"),
    [locations, setLocations] = useState<string[]>([]),
    [permissions, setPermissions] = useState<Record<string, boolean>>({
      sales: true,
    }),
    [msg, setMsg] = useState("");
  async function load(o: string) {
    try {
      if (view === "sessions") {
        setSessions(await api<Session[]>("/api/access/sessions", o));
        return;
      }
      if (view === "roles") {
        setJobRoles(await api<JobRole[]>("/api/access/roles", o));
        return;
      }
      const [e, s, r] = await Promise.all([
        api<Employee[]>("/api/employees", o),
        api<Setup>("/api/setup", o),
        api<JobRole[]>("/api/access/roles", o),
      ]);
      setList(e);
      setSetup(s);
      setJobRoles(r);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Не удалось загрузить раздел");
    }
  }
  useEffect(() => {
    setMsg("");
    getContext()
      .then((c) => {
        setOrg(c.organization_id);
        load(c.organization_id);
      })
      .catch(() => setMsg("Не удалось определить фирму. Войдите повторно."));
  }, [view]);
  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      await api(
        editing ? "/api/employees/" + editing.id : "/api/employees",
        org,
        {
          method: editing ? "PATCH" : "POST",
          body: JSON.stringify(
            editing
              ? {
                  organization_id: org,
                  role,
                  job_role_id: jobRoleId || null,
                  location_ids: locations,
                  full_name: name,
                  phone,
                }
              : {
                  organization_id: org,
                  email,
                  password,
                  full_name: name,
                  phone,
                  role,
                  job_role_id: jobRoleId || null,
                  location_ids: locations,
                },
          ),
        },
      );
      setEditing(null);
      setCreating(false);
      setEmail("");
      setPassword("");
      setName("");
      setMsg(editing ? "Доступ сотрудника обновлён" : "Сотрудник создан");
      await load(org);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }
  async function createRole(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      await api(
        editingRole
          ? "/api/access/roles/" + editingRole.id
          : "/api/access/roles",
        org,
        {
          method: editingRole ? "PATCH" : "POST",
          body: JSON.stringify({
            organization_id: org,
            name,
            role_code: role,
            permissions,
            active: editingRole?.active ?? true,
          }),
        },
      );
      setName("");
      setMsg(editingRole ? "Должность сохранена" : "Должность создана");
      setEditingRole(null);
      setCreating(false);
      await load(org);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }
  async function toggle(e: Employee) {
    await api("/api/employees/" + e.id, org, {
      method: "PATCH",
      body: JSON.stringify({ organization_id: org, active: !e.active }),
    });
    await load(org);
  }
  async function toggleRole(item: JobRole) {
    if (
      item.active &&
      !confirm(
        "Отключить должность? Назначенные сотрудники сохранят базовую роль.",
      )
    )
      return;
    await api("/api/access/roles/" + item.id, org, {
      method: "PATCH",
      body: JSON.stringify({
        organization_id: org,
        name: item.name,
        role_code: item.role_code,
        permissions: item.permissions,
        active: !item.active,
      }),
    });
    await load(org);
  }
  async function revoke(id: string) {
    if (!confirm("Завершить эту сессию?")) return;
    await api("/api/access/sessions/" + id, org, { method: "DELETE" });
    await load(org);
  }
  return (
    <main className="shell">
      <Sidebar />
      <section className="content posterContent">
        <header className="posterHeader">
          <div>
            <h1>
              {view === "sessions"
                ? "Сессии пользователей"
                : view === "roles"
                  ? "Должности"
                  : "Сотрудники"}
            </h1>
            <p>Роли, филиалы и безопасность доступа</p>
          </div>
          {view !== "sessions" && (
            <button
              className="primary"
              onClick={() => {
                setEditing(null);
                setEditingRole(null);
                setJobRoleId("");
                setPermissions({ sales: true });
                setName("");
                setEmail("");
                setPassword("");
                setPhone("");
                setRole("cashier");
                setLocations([]);
                setCreating(true);
              }}
            >
              {view === "roles" ? "Добавить должность" : "Добавить сотрудника"}
            </button>
          )}
        </header>
        {msg && (
          <div className="toast" role="status">
            {msg}
          </div>
        )}
        <div className="toolbar">
          <input
            aria-label="Поиск"
            placeholder="Поиск по имени или названию"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button onClick={() => load(org)}>Обновить</button>
        </div>
        {view === "employees" && (
          <>
            <StaffAccessManager
              org={org}
              employees={list}
              locations={setup.locations}
              jobRoles={jobRoles}
            />
            <details
              className="workspaceCreate"
              open={creating}
              onToggle={(e) => setCreating(e.currentTarget.open)}
            >
              <summary>
                {editing ? "Изменить доступ сотрудника" : "Добавить сотрудника"}
              </summary>
              <form className="panel formGrid" onSubmit={create}>
                <div className="formRow">
                  <input
                    required
                    placeholder="Имя"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <input
                    placeholder="Телефон"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                  {!editing && (
                    <>
                      <input
                        required
                        type="email"
                        placeholder="Email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                      <input
                        required
                        minLength={10}
                        type="password"
                        placeholder="Пароль"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </>
                  )}
                  <select
                    aria-label="Базовая роль"
                    value={role}
                    onChange={(e) => {
                      setRole(e.target.value);
                      setJobRoleId("");
                    }}
                  >
                    {Object.entries(roles)
                      .filter(([k]) => k !== "owner")
                      .map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                  </select>
                  <label>
                    Должность
                    <select
                      value={jobRoleId}
                      onChange={(e) => setJobRoleId(e.target.value)}
                    >
                      <option value="">Права базовой роли</option>
                      {jobRoles
                        .filter((j) => j.active && j.role_code === role)
                        .map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                <div className="formRow">
                  {setup.locations.map((l) => (
                    <label key={l.id}>
                      <input
                        type="checkbox"
                        checked={locations.includes(l.id)}
                        onChange={(e) =>
                          setLocations((x) =>
                            e.target.checked
                              ? [...x, l.id]
                              : x.filter((id) => id !== l.id),
                          )
                        }
                      />
                      {l.name}
                    </label>
                  ))}
                  <button className="primary" disabled={busy}>
                    {busy
                      ? "Сохранение…"
                      : editing
                        ? "Сохранить доступ"
                        : "Создать сотрудника"}
                  </button>
                </div>
              </form>
            </details>
            <article className="posterPanel tablePanel">
              <table>
                <thead>
                  <tr>
                    <th>Сотрудник</th>
                    <th>Роль</th>
                    <th>Филиалы</th>
                    <th>Статус</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {list
                    .filter((e) =>
                      (e.profiles?.full_name || "")
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                    )
                    .map((e) => (
                      <tr key={e.id}>
                        <td>
                          <b>{e.profiles?.full_name || "Без имени"}</b>
                        </td>
                        <td>
                          {roles[e.role] || e.role}
                          {e.job_role_id && (
                            <small className="cellHint">
                              {jobRoles.find((j) => j.id === e.job_role_id)
                                ?.name || "Должность"}
                            </small>
                          )}
                        </td>
                        <td>
                          {e.membership_locations?.length
                            ? e.membership_locations
                                .map(
                                  (x) =>
                                    setup.locations.find(
                                      (l) => l.id === x.location_id,
                                    )?.name,
                                )
                                .filter(Boolean)
                                .join(", ")
                            : "Все филиалы"}
                        </td>
                        <td>{e.active ? "Активен" : "Заблокирован"}</td>
                        <td>
                          {e.role !== "owner" && (
                            <>
                              <button
                                onClick={() => {
                                  setEditing(e);
                                  setName(e.profiles?.full_name || "");
                                  setPhone(e.profiles?.phone || "");
                                  setRole(e.role);
                                  setJobRoleId(e.job_role_id || "");
                                  setLocations(
                                    (e.membership_locations || []).map(
                                      (x) => x.location_id,
                                    ),
                                  );
                                  setCreating(true);
                                }}
                              >
                                Изменить доступ
                              </button>{" "}
                              <button onClick={() => toggle(e)}>
                                {e.active ? "Заблокировать" : "Включить"}
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </article>
          </>
        )}
        {view === "sessions" && (
          <article className="posterPanel tablePanel">
            <table>
              <thead>
                <tr>
                  <th>Пользователь</th>
                  <th>Создана</th>
                  <th>Активность</th>
                  <th>Устройство / IP</th>
                  <th>Уровень</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {sessions
                  .filter((s) =>
                    s.email.toLowerCase().includes(search.toLowerCase()),
                  )
                  .map((s) => (
                    <tr key={s.session_id}>
                      <td>
                        <b>{s.email}</b>
                      </td>
                      <td>{new Date(s.created_at).toLocaleString("ru-RU")}</td>
                      <td>{new Date(s.updated_at).toLocaleString("ru-RU")}</td>
                      <td>
                        {s.user_agent || "—"}
                        <small className="cellHint">{s.ip || ""}</small>
                      </td>
                      <td>{s.aal}</td>
                      <td>
                        <button onClick={() => revoke(s.session_id)}>
                          Завершить
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </article>
        )}
        {view === "roles" && (
          <>
            <details
              className="workspaceCreate"
              open={creating}
              onToggle={(e) => setCreating(e.currentTarget.open)}
            >
              <summary>
                {editingRole ? "Редактировать должность" : "Создать должность"}
              </summary>
              <form className="panel formGrid" onSubmit={createRole}>
                <div className="formRow">
                  <input
                    required
                    placeholder="Название должности"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                  >
                    {Object.entries(roles)
                      .filter(([k]) => k !== "owner")
                      .map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                  </select>
                  <button className="primary" disabled={busy}>
                    {busy
                      ? "Сохранение…"
                      : editingRole
                        ? "Сохранить"
                        : "Создать"}
                  </button>
                </div>
                <p>
                  Разрешения ограничивают базовую роль и проверяются сервером.
                  Снятый флажок запрещает соответствующий раздел.
                </p>
                <div className="permissionGrid">
                  {[
                    "sales",
                    "inventory",
                    "reports",
                    "customers",
                    "finance",
                    "settings",
                  ].map((x) => (
                    <label key={x}>
                      <input
                        type="checkbox"
                        checked={!!permissions[x]}
                        onChange={(e) =>
                          setPermissions((p) => ({
                            ...p,
                            [x]: e.target.checked,
                          }))
                        }
                      />
                      {(
                        {
                          sales: "Продажи",
                          inventory: "Склад",
                          reports: "Отчёты",
                          customers: "Клиенты",
                          finance: "Финансы",
                          settings: "Настройки",
                        } as Record<string, string>
                      )[x] || x}
                    </label>
                  ))}
                </div>
              </form>
            </details>
            <article className="posterPanel tablePanel">
              <table>
                <thead>
                  <tr>
                    <th>Должность</th>
                    <th>Базовая роль</th>
                    <th>Разрешения</th>
                    <th>Статус</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {jobRoles
                    .filter((x) =>
                      x.name.toLowerCase().includes(search.toLowerCase()),
                    )
                    .map((x) => (
                      <tr key={x.id}>
                        <td>
                          <b>{x.name}</b>
                        </td>
                        <td>{roles[x.role_code]}</td>
                        <td>
                          {Object.keys(x.permissions)
                            .filter((k) => x.permissions[k])
                            .map(
                              (k) =>
                                (
                                  ({
                                    sales: "Продажи",
                                    inventory: "Склад",
                                    reports: "Отчёты",
                                    customers: "Клиенты",
                                    finance: "Финансы",
                                    settings: "Настройки",
                                  }) as Record<string, string>
                                )[k] || k,
                            )
                            .join(", ") || "—"}
                        </td>
                        <td>{x.active ? "Активна" : "Отключена"}</td>
                        <td>
                          <button
                            onClick={() => {
                              setEditingRole(x);
                              setName(x.name);
                              setRole(x.role_code);
                              setPermissions(x.permissions);
                              setCreating(true);
                            }}
                          >
                            Редактировать
                          </button>{" "}
                          <button onClick={() => void toggleRole(x)}>
                            {x.active ? "Отключить" : "Включить"}
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </article>
          </>
        )}
      </section>
    </main>
  );
}
export default function Page() {
  return (
    <Suspense>
      <EmployeesPage />
    </Suspense>
  );
}
