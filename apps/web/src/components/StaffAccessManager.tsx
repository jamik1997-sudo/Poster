"use client";
import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/api";
type Employee = {
  id: string;
  profiles?: { full_name?: string };
  active: boolean;
};
type Invitation = {
  id: string;
  email: string;
  role: string;
  expires_at: string;
  accepted_at?: string;
  job_role_id?: string | null;
};
export default function StaffAccessManager({
  org,
  employees,
  locations,
  jobRoles,
}: {
  org: string;
  employees: Employee[];
  locations: { id: string; name: string }[];
  jobRoles: { id: string; name: string; role_code: string; active: boolean }[];
}) {
  const [member, setMember] = useState(""),
    [pin, setPin] = useState(""),
    [email, setEmail] = useState(""),
    [role, setRole] = useState("cashier"),
    [jobRoleId, setJobRoleId] = useState(""),
    [branches, setBranches] = useState<string[]>([]),
    [link, setLink] = useState(""),
    [invites, setInvites] = useState<Invitation[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function reload() {
    setInvites(await api<Invitation[]>("/api/employees/invitations", org));
  }
  useEffect(() => {
    let active = true;
    if (org)
      api<Invitation[]>("/api/employees/invitations", org)
        .then((r) => {
          if (active) setInvites(r);
        })
        .catch((e) => {
          if (active) setMessage(e.message);
        });
    return () => {
      active = false;
    };
  }, [org]);
  async function savePin(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api(`/api/employees/${member}/pin`, org, {
        method: "PUT",
        body: JSON.stringify({ organization_id: org, pin }),
      });
      setPin("");
      setMessage("PIN сохранён. Старые PIN-сессии сотрудника завершены.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка сохранения");
    } finally {
      setBusy(false);
    }
  }
  async function invite(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setLink("");
    try {
      const r = await api<{ token: string }>(
        "/api/employees/invitations",
        org,
        {
          method: "POST",
          body: JSON.stringify({
            organization_id: org,
            email,
            role,
            job_role_id: jobRoleId || null,
            location_ids: branches,
          }),
        },
      );
      const url = new URL("/invite", window.location.origin);
      url.searchParams.set("organization_id", org);
      url.searchParams.set("token", r.token);
      setLink(url.toString());
      setMessage("Ссылка действует 7 дней. Передайте её сотруднику.");
      await reload();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка приглашения");
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/employees/invitations/" + id, org, { method: "DELETE" });
      await reload();
      setMessage("Приглашение отозвано");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Ошибка отзыва");
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="panel settingsForm">
      <h2>Вход на кассу и приглашения</h2>
      <form className="formGrid" onSubmit={savePin}>
        <label>
          Сотрудник
          <select
            required
            value={member}
            onChange={(e) => setMember(e.target.value)}
          >
            <option value="">Выберите сотрудника</option>
            {employees
              .filter((e) => e.active)
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.profiles?.full_name || "Без имени"}
                </option>
              ))}
          </select>
        </label>
        <label>
          Новый PIN (6–8 цифр)
          <input
            required
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            pattern="[0-9]{6,8}"
            minLength={6}
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          />
        </label>
        <button disabled={busy || !org}>Сохранить PIN</button>
        <a href="/pos-login">Открыть вход в кассу по PIN</a>
      </form>
      <h3>Пригласить сотрудника</h3>
      <form className="formGrid" onSubmit={invite}>
        <label>
          Email
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          Роль
          <select
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setJobRoleId("");
            }}
          >
            {Object.entries({
              cashier: "Кассир",
              seller: "Продавец",
              waiter: "Официант",
              manager: "Менеджер",
              storekeeper: "Кладовщик",
              admin: "Администратор",
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Должность
          <select
            value={jobRoleId}
            onChange={(e) => setJobRoleId(e.target.value)}
          >
            <option value="">Права базовой роли</option>
            {jobRoles
              .filter((item) => item.active && item.role_code === role)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
        </label>
        <fieldset>
          <legend>Филиалы (без выбора — все)</legend>
          {locations.map((l) => (
            <label key={l.id}>
              <input
                type="checkbox"
                checked={branches.includes(l.id)}
                onChange={(e) =>
                  setBranches((b) =>
                    e.target.checked
                      ? [...b, l.id]
                      : b.filter((x) => x !== l.id),
                  )
                }
              />
              {l.name}
            </label>
          ))}
        </fieldset>
        <button disabled={busy || !org}>Создать ссылку-приглашение</button>
      </form>
      {link && (
        <label>
          Ссылка
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
        </label>
      )}
      {message && <p role="status">{message}</p>}
      <ul>
        {invites.map((i) => (
          <li key={i.id}>
            {i.email} ·{" "}
            {i.accepted_at
              ? "Принято"
              : new Date(i.expires_at).getTime() <= Date.now()
                ? "Истекло"
                : "Ожидает"}{" "}
            {!i.accepted_at &&
              new Date(i.expires_at).getTime() > Date.now() && (
                <button disabled={busy} onClick={() => void revoke(i.id)}>
                  Отозвать
                </button>
              )}
          </li>
        ))}
      </ul>
    </article>
  );
}
